// ==========================================
// 7b. MODULE VẬN HÀNH — 3 luồng ĐỘC LẬP (operationOrders/operationStoreOpenings/operationRepairs), mỗi
// luồng 1 collection + 1 quyền tạo + 1 dept-workflow map riêng (xem lib/workflowEngine.js). operationOrders
// GIỮ NGUYÊN quy trình duyệt cũ — cùng khuôn tạo-thẳng-PENDING của officeReqs (không có bước NHÁP thủ
// công), DRAFT chỉ quay lại qua "Yêu Cầu Bổ Sung" (dùng chung BOSUNG_MODULE_META/openBosungEditModal()
// đã nối ở trên). operationStoreOpenings/operationRepairs KHÔNG còn qua phê duyệt (Mục H, 60c473b) —
// status đi thẳng APPROVED ngay lúc tạo, không có PENDING/DRAFT/"Bổ Sung" nào cho 2 luồng này nữa.
// OPERATION_KIND_META gom mọi khác biệt giữa 3 luồng vào 1 chỗ để renderOperationList()/
// openOperationProcessModal() dùng chung logic (2 luồng sau chỉ còn hiển thị "Xem chi tiết", không bao
// giờ hiện nút Duyệt/Từ chối/Bổ sung vì canApprove luôn false — status không bao giờ là PENDING).
// ==========================================
const OPERATION_KIND_META = {
  // operationOrders: "wfMap" theo PHÒNG BAN đã bị bỏ hẳn (đợt "Tách Đơn Hàng Siêu Thị/HO") — quy trình
  // duyệt giờ theo MỨC GIÁ TRỊ, TÁCH RIÊNG Siêu Thị/HO theo item.orderLocationType, resolve ĐÚNG cho
  // TỪNG hồ sơ qua resolveWfConfigForItem (o) thay vì tra 1 map phẳng theo dept — xem
  // resolveOperationOrderWorkflowConfigForItemClient() (core.js). 2 kind kia (operationStoreOpenings/
  // operationRepairs) vẫn theo phòng ban, resolveWfConfigForItem chỉ là wrapper tra wfMap()[dept] để mọi
  // hàm dùng chung (buildOperationRowHTML/renderOperationList/openOperationProcessModal...) gọi thống
  // nhất 1 API bất kể kind nào, không cần if/else theo kind ở từng nơi gọi.
  operationOrders: {
    list: () => DB.operationOrders,
    resolveWfConfigForItem: (o) => resolveOperationOrderWorkflowConfigForItemClient(o),
    permCreate: 'operationOrderCreate',
    codeAbbr: 'DH',
    tableBody: 'operationOrderTableBody',
    dashboardCards: 'operationOrderDashboardCards',
    pagKey: 'operationOrder',
    logModule: 'OPERATION_ORDER',
    titleField: (o) => o.title,
    subLabel: 'Đơn hàng',
    // lastUpdatedId: id div "Cập nhật lúc..." của ĐÚNG màn này (11/2026, nút "🔄 Làm Mới" — xem
    // refreshOperationOrderList()/moduleRefreshLastUpdatedLabel() ở cuối renderOperationList()).
    lastUpdatedId: 'opOrderLastUpdated'
  },
  operationStoreOpenings: {
    list: () => DB.operationStoreOpenings,
    wfMap: () => DB.operationStoreOpenDeptWorkflows || {},
    resolveWfConfigForItem: (o) => OPERATION_KIND_META.operationStoreOpenings.wfMap()[o.dept],
    permCreate: 'operationStoreOpenCreate',
    codeAbbr: 'MMST',
    tableBody: 'operationStoreOpenTableBody',
    dashboardCards: 'operationStoreOpenDashboardCards',
    pagKey: 'operationStoreOpen',
    logModule: 'OPERATION_STORE_OPEN',
    titleField: (o) => o.storeName,
    subLabel: 'Đề xuất mở mới siêu thị',
    lastUpdatedId: 'opStoreOpenLastUpdated'
  },
  operationRepairs: {
    list: () => DB.operationRepairs,
    wfMap: () => DB.operationRepairDeptWorkflows || {},
    resolveWfConfigForItem: (o) => OPERATION_KIND_META.operationRepairs.wfMap()[o.dept],
    permCreate: 'operationRepairCreate',
    codeAbbr: 'SCST',
    tableBody: 'operationRepairTableBody',
    dashboardCards: 'operationRepairDashboardCards',
    pagKey: 'operationRepair',
    logModule: 'OPERATION_REPAIR',
    // LỖI ĐÃ VÁ (11/2026, người dùng báo "tiêu đề đặt cho hồ sơ... không lấy được tiêu đề lớn" ở Danh
    // Mục Đầu Tư): trước đây chỉ trả o.title ("Nội Dung Sửa Chữa", VD "Sửa chữa lớn"), thiếu hẳn
    // o.storeName — trong khi buildOperationRowHTML() (màn "Sửa chữa" gốc) LUÔN hiện CẢ 2 (storeName in
    // đậm + title bên dưới). titleField dùng ở RẤT NHIỀU nơi (cột "Siêu Thị / Nội Dung" của Danh Mục Đầu
    // Tư/Thực Hiện/Nghiệm Thu, tiêu đề các modal, tìm kiếm từ khoá, thông báo email...) nên sửa ĐÚNG 1
    // chỗ này thay vì vá lẻ từng nơi gọi — nhân tiện cũng sửa luôn lỗi tìm kiếm theo tên siêu thị không ra
    // kết quả ở các màn đó (trước đây chỉ khớp theo "Nội Dung", không khớp theo tên siêu thị).
    titleField: (o) => o.storeName ? `${o.storeName} — ${o.title}` : o.title,
    subLabel: 'Đề xuất sửa chữa siêu thị',
    lastUpdatedId: 'opRepairLastUpdated'
  }
};

// activeOperationOrderSubTab — cấp lồng thứ 2 bên trong tab "📦 Đơn Hàng": đợt "Tách Đơn Hàng Siêu Thị/
// HO" đổi từ 2 sub-tab ('LIST'/'REPORT') sang 3 sub-tab 'STORE' ("Đặt Hàng Tại Siêu Thị")/'HO' ("Đặt
// Hàng Tại HO")/'REPORT' (mở rộng, xem renderOperationOrderReport() bên dưới) — 'STORE'/'HO' dùng
// CHUNG 1 khối DOM (form tạo/bộ lọc/bảng danh sách, #opOrderListPanel) y hệt cơ chế sub-tab "Bán Lẻ"/
// "Bán Buôn" của module-itsupport-price.js (activeItPriceSubTab) thay vì nhân đôi HTML: khác biệt DUY
// NHẤT giữa 2 tab là orderLocationType gắn ngầm vào đơn tạo mới + bộ lọc "Nơi Nhận"/danh sách chỉ hiện
// đúng loại đang chọn — KHÔNG có dropdown chọn tay orderLocationType nào (mirror priceType). Cùng khuôn
// activeOperationStoreSubTab (khai ở core.js vì cần sẵn NGAY sau đăng nhập) nhưng biến này KHÔNG cần
// vậy — tab "Đơn Hàng" luôn là sub-tab MẶC ĐỊNH của Vận Hành (VAN_HANH_SUBTAB_TO_KIND.ORDERS) nên biến
// này chỉ cần tồn tại khi module-vanhanh.js đã nạp (đúng lúc setVanHanhSubTab('ORDERS') chạy lần đầu).
let activeOperationOrderSubTab = 'STORE';
const OPERATION_ORDER_SUBTAB_LABELS = { STORE: '🏬 Đặt Hàng Tại Siêu Thị', HO: '🏢 Đặt Hàng Tại HO' };
function setOperationOrderSubTab(tab) {
  if (tab !== activeOperationOrderSubTab) setFormTab('opOrder', 'LIST');
  // Mục 0 (10/2026): AND thêm checkbox vanHanhOrdersStore/Ho/Report/Receipt.
  const opOrderKeyMap = { STORE: 'vanHanhOrdersStore', HO: 'vanHanhOrdersHo', REPORT: 'vanHanhOrdersReport', RECEIPT: 'vanHanhOrdersReceipt' };
  // TẠM ẨN sub-tab RECEIPT (theo yêu cầu người dùng, đợt tiếp nối "Phiếu Phê Duyệt" operationOrders —
  // quy trình giờ dừng hẳn ở "Đã phê duyệt", không còn tự động chuyển "Chờ nhập hàng" nữa, xem
  // lib/workflowEngine.js) — ép `false` bất kể quyền `vanHanhOrdersReceipt` của từng user, KHÔNG xoá
  // checkbox/hàm render — chỉ cần bỏ dòng ép `false` này (trả lại `hasModuleAccess(...)` như cũ) để bật
  // lại nếu người dùng yêu cầu sau này.
  const opOrderTabOrder = ['STORE', 'HO', 'REPORT', 'RECEIPT'].map(k => [k, k === 'RECEIPT' ? false : hasModuleAccess(currentUser, opOrderKeyMap[k])]);
  const curOpOrderTab = opOrderTabOrder.find(([k]) => k === tab);
  if (!curOpOrderTab || !curOpOrderTab[1]) {
    // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Cao — cùng lớp "stuck-fallback" đã vá ở
    // setItSupportSubTab() v24.77): trước đây `|| tab` GIỮ NGUYÊN tab đang xin mở khi KHÔNG còn sibling
    // nào được phép (cả 4 checkbox vanHanhOrdersStore/Ho/Report/Receipt đều bị tắt) — các nhánh render
    // bên dưới vẫn chạy tiếp với tab cũ. Đổi về `null` để dừng hẳn (xem `if (!tab) return;`).
    const fallback = opOrderTabOrder.find(([, ok]) => ok);
    tab = fallback ? fallback[0] : null;
  }
  activeOperationOrderSubTab = tab;
  const isList = tab === 'STORE' || tab === 'HO';
  document.getElementById('opOrderListPanel').classList.toggle('hidden', !isList);
  document.getElementById('opOrderReportPanel').classList.toggle('hidden', tab !== 'REPORT');
  // "🧾 Duyệt Nhập/Hủy Đơn Hàng" (đợt "Duyệt Nhập/Hủy Đơn Hàng tập trung") — sub-tab thứ 4 MỚI, cùng cấp
  // với STORE/HO/REPORT (KHÔNG lồng trong opOrderListPanel vì đó là danh sách ĐẦY ĐỦ mọi trạng thái theo
  // đúng orderLocationType đang chọn, còn tab này CHỈ hiện đúng AWAITING_RECEIPT mà NGƯỜI DÙNG HIỆN TẠI
  // được quyền operationOrderReceiptManage xử lý, gộp CẢ HO lẫn Siêu Thị trong CÙNG 1 bảng).
  document.getElementById('opOrderReceiptPanel').classList.toggle('hidden', tab !== 'RECEIPT');
  opOrderTabOrder.forEach(([key, allowed]) => {
    const btn = document.getElementById(`btnOpOrderSub${key}`);
    if (!btn) return;
    btn.className = `px-3 py-1 rounded text-xs font-bold ${key === tab ? 'bg-cyan-700 text-white' : 'bg-gray-200 text-gray-700'}` + (allowed ? '' : ' hidden');
  });
  if (isList) {
    const badge = document.getElementById('operationOrderFormSubTabBadge');
    if (badge) badge.innerText = OPERATION_ORDER_SUBTAB_LABELS[tab] || '';
    resetListPage('operationOrder');
    renderOperationOrderList();
    // Tách mã ST/HO (10/2026) — mã sinh sẵn phụ thuộc activeOperationOrderSubTab (xem
    // generateOperationOrderCode() bên dưới), nên phải sinh lại NGAY khi đổi sub-tab, nếu không mã hiện
    // trên form vẫn mang hậu tố của tab CŨ trong khi orderLocationType submit lên lại là tab MỚI.
    const codeEl = document.getElementById('voCode');
    if (codeEl) codeEl.value = generateOperationOrderCode();
    // "Nhóm Phê Duyệt Cuối" (10/2026) — vẽ lại đúng moduleKey khớp sub-tab STORE/HO đang mở, mỗi bên 1
    // bộ nhóm/cấp độc lập.
    renderExtraApprovalMount(`OPERATION_ORDER_${tab}`, 'extraApprovalMount_OPERATION_ORDER');
  } else if (tab === 'REPORT') {
    renderOperationOrderReport();
  } else if (tab === 'RECEIPT') {
    renderOperationOrderReceiptApprovalTab();
  }
}

let activeVanHanhSubTab = 'ORDERS';
// STORE_OPEN/REPAIR không còn ở cấp 1 — đã gộp vào tab cha 'STORE' (xem setOperationStoreSubTab() bên
// dưới, cấp lồng thứ 2 cùng khuôn setTrainingLmsTab()). VAN_HANH_SUBTAB_TO_KIND chỉ còn dùng cho ORDERS
// ở cấp 1 — Estimate/Execution/Acceptance/Report không có 1 "kind" duy nhất (gộp cả 2 collection).
const VAN_HANH_SUBTAB_TO_KIND = { ORDERS: 'operationOrders' };

function setVanHanhSubTab(subTab) {
  // Mục 0 (10/2026): AND thêm checkbox vanHanhOrders/vanHanhStoreGroup/vanHanhItpriceTab. SHELF (Kiểm
  // Soát Hàng Hóa, Phase 1 MVP 11/2026) thêm vanHanhShelfTab, cùng khuôn.
  // "📋 Kiểm Kê" (12/2026) — ĐÃ promote thành module chính riêng ở sidebar (xem switchTab('kiemKe') +
  // setKiemKeSubTab() ở core.js/module-vanhanh.js), KHÔNG còn là sub-tab của Vận Hành nữa.
  const vhKeyMap = { ORDERS: 'vanHanhOrders', STORE: 'vanHanhStoreGroup', ITPRICE: 'vanHanhItpriceTab', SHELF: 'vanHanhShelfTab' };
  const vhTabOrder = ['ORDERS', 'STORE', 'ITPRICE', 'SHELF'].map(k => [k, hasModuleAccess(currentUser, vhKeyMap[k])]);
  const curVhTab = vhTabOrder.find(([k]) => k === subTab);
  if (!curVhTab || !curVhTab[1]) {
    // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Cao — cùng lớp "stuck-fallback" đã vá ở
    // setItSupportSubTab() v24.77): trước đây `|| subTab` GIỮ NGUYÊN tab đang xin mở khi KHÔNG còn
    // sibling nào được phép (cả 3 checkbox vanHanhOrders/vanHanhStoreGroup/vanHanhItpriceTab đều bị tắt).
    // Đổi về `null` — các nhánh render bên dưới (`if (subTab === 'ORDERS')`/`if (subTab === 'STORE') ...
    // else if (subTab === 'ITPRICE')`) đều là so sánh trực tiếp với 1 giá trị cụ thể nên tự động không
    // khớp `null`, không cần thêm guard riêng.
    const fallback = vhTabOrder.find(([, ok]) => ok);
    subTab = fallback ? fallback[0] : null;
  }
  activeVanHanhSubTab = subTab;
  const tabs = [
    ['ORDERS', 'vanHanhOrdersWrap', 'btnVanHanhSubOrders'],
    ['STORE', 'vanHanhStoreWrap', 'btnVanHanhSubStore'],
    // "Phê Duyệt Giá Bán Buôn" (10/2026) — chỉ form tạo đề xuất, xem chú thích ở vanHanhItPriceWrap.
    ['ITPRICE', 'vanHanhItPriceWrap', 'btnVanHanhSubItPrice'],
    // "Kiểm Soát Hàng Hóa" (Phase 1 MVP, 11/2026) — xem setVanHanhShelfSubTab() bên dưới.
    ['SHELF', 'vanHanhShelfWrap', 'btnVanHanhSubShelf']
  ];
  const vhAllowedMap = Object.fromEntries(vhTabOrder);
  tabs.forEach(([key, wrapId, btnId]) => {
    const isActive = key === subTab;
    document.getElementById(wrapId).classList.toggle('hidden', !isActive);
    const btn = document.getElementById(btnId);
    btn.className = `px-3 py-1 rounded text-xs font-bold ${isActive ? 'bg-cyan-700 text-white' : 'bg-gray-200 text-gray-700'}` + (vhAllowedMap[key] ? '' : ' hidden');
  });
  const kind = VAN_HANH_SUBTAB_TO_KIND[subTab];
  if (kind) renderOperationList(kind);

  if (subTab === 'ORDERS') {
    document.getElementById('voCode').value = generateOperationOrderCode();
    if (operationOrderItems.length === 0) addOperationOrderItemRow(); else renderOperationOrderItemsTable();
    renderDynamicInputsForModule('OPERATION_ORDER', 'dynamicFieldsContainer_OPERATION_ORDER');
    // Cấp lồng thứ 2 MỚI (đợt "Báo Cáo + Nhập Hàng") — 2 sub-tab "📋 Danh Sách"/"📊 Báo Cáo" bên trong
    // chính tab Đơn Hàng, xem setOperationOrderSubTab() ở trên.
    setOperationOrderSubTab(activeOperationOrderSubTab);
  }
  if (subTab === 'STORE') {
    // updateOperationStoreSubTabVisibility() (v23.10): gọi LẠI ở đây (không chỉ ở finishLogin()) — từ khi
    // khung HTML của vanHanhSection tải lười, lần gọi ĐẦU (finishLogin(), core.js) chạy TRƯỚC KHI các nút
    // này có mặt trong DOM nên phải bỏ qua phần tô ẩn/hiện (xem chú thích tại hàm đó); gọi lại đúng lúc
    // này — sau khi cả module lẫn khung HTML của tab đã chắc chắn sẵn sàng (switchTab()) — để áp đúng
    // quyền hiện/ẩn từng nút sub-tab thật sự lên DOM.
    updateOperationStoreSubTabVisibility(currentUser);
    setOperationStoreSubTab(activeOperationStoreSubTab);
  } else if (subTab === 'ITPRICE') {
    enterVanHanhItPriceForm();
  } else if (subTab === 'SHELF') {
    // Header "📍 Siêu Thị: ..." (11/2026) — xem renderVanHanhShelfStoreHeader() ngay dưới (tự ẩn/hiện
    // đúng 1 trong 2 khối header tĩnh/picker chọn siêu thị bất kỳ, theo quyền shelfAnyStoreAccess).
    renderVanHanhShelfStoreHeader();
    setVanHanhShelfSubTab(activeVanHanhShelfSubTab);
  }
}

// ===== "📋 Kiểm Soát Hàng Hóa" — Phase 1 MVP (11/2026) + bổ sung Phần A/B (11/2026, sau khi Phase 1 đã
// merge): 4 sub-tab cấp 2: Ghi Nhận (mọi người có shelfRecordCreate)/Quầy Kệ (CHỈ shelfLocationManage —
// quản lý danh mục quầy kệ, giờ có Sửa/Ngừng dùng + Nhập/Xuất Excel)/Hạn Sử Dụng (mọi người)/Ngưỡng Tồn
// (CHỈ shelfLocationManage — DÙNG LẠI quyền này, không tách quyền riêng, xem lib/createValidation.js).
// CHƯA có (để pha sau, chờ xác nhận nguồn tồn kho hệ thống + mẫu response API): Đối Chiếu Tồn Kho,
// quét mã vạch camera, offline-first. =====
let activeVanHanhShelfSubTab = 'RECORD';
// shelfStoreOverrideDept (11/2026, quyền shelfAnyStoreAccess "🔑 Được Chọn Siêu Thị Bất Kỳ") — biến
// trạng thái module-level: siêu thị người dùng ĐANG CHỌN tạm để thao tác (khác currentUser.dept cố
// định), reset về '' (= dùng lại currentUser.dept) MỖI KHI tải lại trang/đăng nhập lại — KHÔNG lưu
// localStorage, CỐ Ý để tránh 1 người quên đã chọn siêu thị khác từ lần trước rồi ghi nhận nhầm. Mọi
// hàm render/lọc phía client ĐANG đọc currentUser.dept cho đúng 4 tab thao tác Kiểm Soát Hàng Hóa (Ghi
// Nhận/Quầy Kệ/Hạn Sử Dụng/Ngưỡng Tồn + Đối Chiếu/Báo Cáo/Kiểm Tra Giá) phải đổi sang
// getEffectiveShelfDept() — KHÔNG đụng tới currentUser.dept dùng cho các module khác (Đơn Hàng/Mở Mới/
// Sửa Chữa...) hay chính currentUser.dept thật (vẫn giữ cho creator attribution/mọi nơi khác).
// shelfFetch()/getShelfStoreOverrideHeaderValue() — mọi request tới /api/shelf-stock/* (file này) VÀ
// callCreateAction('shelfLocations'/'shelfRecords'/'shelfStockThresholds', ...) (core.js) PHẢI gửi kèm
// header X-Shelf-Store-Override khi đang chọn siêu thị khác — server xác thực lại NGHIÊM qua
// getShelfEffectiveUserFromReq() (lib/shelfStockEdit.js), không tin riêng state phía client.
let shelfStoreOverrideDept = '';
function getEffectiveShelfDept() {
  return shelfStoreOverrideDept || currentUser.dept;
}
function getShelfStoreOverrideHeaderValue() {
  return shelfStoreOverrideDept || '';
}
function shelfFetch(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  // encodeURIComponent() BẮT BUỘC — header HTTP chỉ nhận ByteString (ASCII/Latin-1), tên siêu thị tiếng
  // Việt có dấu (VD "ị"=U+1ECB) vượt hẳn 255, gán thẳng sẽ bị browser tự throw TypeError ngay khi gọi
  // fetch(). Server giải mã lại ĐÚNG 1 lần ở getShelfEffectiveUserFromReq() (lib/shelfStockEdit.js).
  if (shelfStoreOverrideDept) headers['X-Shelf-Store-Override'] = encodeURIComponent(shelfStoreOverrideDept);
  return fetch(url, { ...opts, headers });
}
// renderVanHanhShelfStoreHeader() — tự ẩn/hiện ĐÚNG 1 trong 2 khối: header tĩnh "📍 Siêu Thị: ..." (mặc
// định, DB.stores.includes(currentUser.dept) mirror ĐÚNG cách module-admin-userstaging.js suy luận
// posType STORE từ dept — dept không nằm trong danh mục siêu thị, VD quản lý vùng ở HO có quyền
// shelfReportView xem nhiều siêu thị, thì nói rõ đang xem nhiều siêu thị) HOẶC picker "🔑 Được Chọn Siêu
// Thị Bất Kỳ" (admin || shelfAnyStoreAccess, xem vanHanhShelfStoreOverrideWrap/vanHanhSection.html).
function renderVanHanhShelfStoreHeader() {
  const canPickAnyStore = !!(currentUser.perms?.admin || currentUser.perms?.shelfAnyStoreAccess);
  const headerWrap = document.getElementById('vanHanhShelfStoreHeaderWrap');
  const overrideWrap = document.getElementById('vanHanhShelfStoreOverrideWrap');
  if (headerWrap) headerWrap.classList.toggle('hidden', canPickAnyStore);
  if (overrideWrap) overrideWrap.classList.toggle('hidden', !canPickAnyStore);
  if (!canPickAnyStore) {
    // Mất quyền giữa phiên (admin vừa tắt quyền, đăng nhập lại) — không giữ lại override cũ của lần
    // trước, tránh ghi nhận nhầm vào siêu thị không còn được phép chọn.
    shelfStoreOverrideDept = '';
    const vhShelfStoreLabel = document.getElementById('vanHanhShelfStoreHeaderName');
    if (vhShelfStoreLabel) {
      vhShelfStoreLabel.textContent = (DB.stores || []).includes(currentUser.dept)
        ? currentUser.dept
        : `${currentUser.dept} (xem nhiều siêu thị theo quyền báo cáo)`;
    }
    return;
  }
  // Ô tìm-kiếm-gõ-chọn ĐƠN (sdd*, 11/2026 — đổi từ SELECT thường, xem chú thích đầy đủ ở
  // vanHanhSection.html): nạp danh sách siêu thị vào dropdown gợi ý + đồng bộ lại giá trị đang hiển thị
  // trong ô gõ theo ĐÚNG shelfStoreOverrideDept hiện tại (rỗng = chưa chọn, dùng siêu thị của chính mình).
  const searchInput = document.getElementById('vanHanhShelfStoreOverrideSearchInput');
  if (searchInput) {
    const stores = (DB.stores || []).slice().sort((a, b) => a.localeCompare(b, 'vi'));
    sddSetOptions('vanHanhShelfStoreOverrideDropdown', stores);
    searchInput.value = shelfStoreOverrideDept || '';
  }
  renderShelfStoreOverrideConfirm();
}
function renderShelfStoreOverrideConfirm() {
  const confirmEl = document.getElementById('vanHanhShelfStoreOverrideConfirm');
  if (!confirmEl) return;
  if (!shelfStoreOverrideDept) {
    confirmEl.classList.add('hidden');
    confirmEl.textContent = '';
    return;
  }
  confirmEl.classList.remove('hidden');
  confirmEl.textContent = `✅ Đang thao tác tại Siêu Thị: ${shelfStoreOverrideDept}. Ghi Nhận/Quầy Kệ/Hạn Sử Dụng/Ngưỡng Tồn/Đối Chiếu/Báo Cáo/Kiểm Tra Giá bên dưới đều áp dụng cho ĐÚNG siêu thị này — chọn siêu thị khác ở ô trên bất cứ lúc nào để chuyển sang.`;
}
// onShelfStoreOverrideSearchChanged() — đổi siêu thị xong phải tải/vẽ lại ĐÚNG đúng sub-tab đang mở
// (giống hệt lúc mở tab lần đầu — setVanHanhShelfSubTab() đã tự gọi đúng hàm nạp dữ liệu cho từng tab
// theo getEffectiveShelfDept() mới), không chỉ đổi label suông.
//
// Ô tìm-kiếm-gõ-chọn ĐƠN (sdd*, 11/2026, thay cho onShelfStoreOverrideChange() cũ đọc <select>.value) —
// 'change' chỉ bắn khi BẤM CHỌN 1 gợi ý (hoặc Enter trên dòng đang tô sáng, xem sddHandleTrigger()/listener
// click [data-sdd-idx] ở core.js) hoặc lúc rời ô (blur) sau khi gõ tay. Validate text đã gõ PHẢI khớp
// NGUYÊN VĂN 1 tên siêu thị thật (cùng khuôn resolveShelfSystemInventoryInput()) — gõ dở/gõ sai KHÔNG
// được coi là đã chọn, tránh xoá nhầm lựa chọn hợp lệ trước đó chỉ vì 1 lượt blur không chọn gì. Gõ RỖNG
// là lựa chọn HỢP LỆ (= bỏ chọn, quay lại dùng siêu thị của chính mình) — giữ đúng ngữ nghĩa "-- Chọn
// siêu thị --" của SELECT cũ.
function onShelfStoreOverrideSearchChanged() {
  const input = document.getElementById('vanHanhShelfStoreOverrideSearchInput');
  const text = input ? input.value.trim() : '';
  if (text) {
    const matched = (DB.stores || []).find(s => s === text);
    if (!matched) { if (input) input.value = shelfStoreOverrideDept || ''; return; }
    shelfStoreOverrideDept = matched;
  } else {
    shelfStoreOverrideDept = '';
  }
  renderShelfStoreOverrideConfirm();
  editingShelfLocationId = null;
  editingShelfRecordId = null;
  editingShelfStockThresholdId = null;
  setVanHanhShelfSubTab(activeVanHanhShelfSubTab);
}
function canManageShelfLocationsClient(user) {
  return !!(user?.perms?.admin || user?.perms?.shelfLocationManage);
}
function canCreateShelfRecordClient(user) {
  return !!(user?.perms?.admin || user?.perms?.shelfRecordCreate);
}
// ===== "📋 Kiểm Kê" — module chính riêng ở sidebar (12/2026, PROMOTE khỏi Vận Hành theo yêu cầu người
// dùng "chuyển kiểm kê thành module chính ở slide bar như vận hành, mua hàng" — trước đó từng sống như
// 1 sub-tab của Vận Hành, bản thân trang fragment đã dời sang public/fragments/kiemKeSection.html).
// Phân quyền khối RIÊNG "27. Kiểm Kê" (core.js BUSINESS_MODULES key 'kiemKe' không có parent — đã độc
// lập với Vận Hành TỪ TRƯỚC đợt promote này, nên không đổi gì phần quyền) — gác bằng
// canAccessStocktakeModule() (core.js) ở switchTab('kiemKe'), dispatch trực tiếp setKiemKeSubTab()
// (KHÔNG còn qua setVanHanhSubTab()/vhKeyMap.STOCKTAKE nữa). =====
let activeKiemKeSubTab = 'PERIOD';
let kkPeriodLoaiFilter = ''; // '' = tất cả, 'GOM_MA' | 'THONG_KE'
let kkPeriodSessionsCache = [];
// kkPeriodBulkSelected (MỚI, 12/2026, theo yêu cầu người dùng "làm cách nào tôi xóa hết" — nhiều kỳ Nháp
// tạo RIÊNG LẺ trước đây, không chung batchId, nên cascade theo đợt (kkPeriodActionWithSiblings) không
// gộp xoá được) — tập id đang được tick chọn ở Tab 1, KHÔNG phụ thuộc cùng batch hay không, xem
// toggleKkPeriodBulkSelect()/deleteSelectedKkPeriods() ngay dưới renderKkPeriodList().
let kkPeriodBulkSelected = new Set();
// kkPeriodDeptSelected — CHỈ dùng khi admin (người không cố định 1 siêu thị) chọn siêu thị để quản lý
// kỳ; người thường luôn dùng đúng currentUser.dept, KHÔNG có cờ "chọn siêu thị bất kỳ" nào ở đây (đúng
// yêu cầu "allowlist tuyệt đối, không có cờ bất kỳ" — khác hẳn shelfAnyStoreAccess ở Kiểm Soát Hàng Hóa).
let kkPeriodDeptSelected = '';
// kkPeriodShowAllDepts (MỚI, 12/2026, theo yêu cầu TRỰC TIẾP người dùng: "Tôi muốn chọn all siêu thị...
// chọn all siêu thị đang có kỳ kiểm kê không phải vào từng siêu thị để chọn" — xem GET /sessions?scope=
// manage-all, routes/stocktake.js) — biến RIÊNG của Tab 1, CHỦ Ý KHÔNG tái dùng/ghi đè kkPeriodDeptSelected
// (biến đó còn dùng CHUNG cho Tab 5/6/8 qua kkEffectiveDept() — nhét 1 giá trị sentinel "tất cả" vào đó
// sẽ phá các tab kia, VD Tab 5 tưởng "tất cả" là 1 tên siêu thị thật). CHỈ Admin thấy/dùng được (khớp gate
// scope=manage-all ở server) — reset về false mỗi lần vào lại Tab 1 từ tab khác không cần thiết (giữ lựa
// chọn xuyên suốt phiên làm việc cho tiện, như kkPeriodDeptSelected vẫn đang làm).
let kkPeriodShowAllDepts = false;

function canManageKiemKePeriodClient(user) { return !!(user?.perms?.admin || user?.perms?.kiemKePeriodManage); }
// canCloseKiemKePeriodForDeptClient/canReopenKiemKePeriodForDeptClient (12/2026, theo yêu cầu người dùng:
// "đóng kỳ tôi chỉ cho phép phân cho người đóng kỳ thôi, còn mở kỳ phải có quyền cao hơn" — TÁCH HẲN 2
// quyền, không dùng chung 1 khối {all,depts} nữa) — mirror ĐÚNG canCloseStocktakePeriodForDept/
// canReopenStocktakePeriodForDept (lib/stocktakeEngine.js):
// - Đóng Kỳ (kiemKePeriodCloseManage {all,depts[]}) — CỘNG THÊM, admin/kiemKePeriodManage (đúng dept
//   mình) vẫn Đóng Kỳ được như cũ, quyền mới chỉ mở rộng thêm siêu thị KHÁC.
// - Mở Lại Kỳ Đã Chốt (kiemKePeriodReopenManage) — CỐ Ý là cờ PHẲNG đơn giản (KHÔNG {all,depts}), vì đây
//   là quyền "cao hơn" theo đúng yêu cầu người dùng: bật là mở lại được MỌI siêu thị, không có mức hẹp
//   hơn — trước đây CHỈ Admin mở lại được, nay thêm được đúng 1 mức: bật cờ này = mọi siêu thị.
function canCloseKiemKePeriodForDeptClient(user, dept) {
  if (user?.perms?.admin) return true;
  if (user?.perms?.kiemKePeriodManage && dept === user?.dept) return true;
  const v = user?.perms?.kiemKePeriodCloseManage;
  if (!v || typeof v !== 'object') return false;
  if (v.all) return true;
  return Array.isArray(v.depts) && v.depts.includes(dept);
}
function canReopenKiemKePeriodForDeptClient(user, _dept) {
  return !!(user?.perms?.admin || user?.perms?.kiemKePeriodReopenManage === true);
}
// canDoStocktakeGomMaClient/KiemDemClient/KiemSoatClient, canManageStocktakeShelfConfigClient/
// ShelfLockClient/ShelfLockForDeptClient, canConfirmStocktakeClient/ForDeptClient,
// canSeeStocktakeShelfConfigTabClient/ConfirmTabClient, canManageStocktakeUserAccessClient — CHUYỂN sang
// core.js (12/2026, đợt thêm dropdown sidebar "📋 Kiểm Kê" giống "⚙️ Vận Hành", xem updateKiemKeNavVisibility())
// vì sidebar cần các hàm này NGAY khi đăng nhập, trước khi module này (tải lười) kịp tải — cùng khuôn
// canAccessOperationSubTab() đã sống sẵn ở core.js cho Vận Hành.
// kkSelectableDepts() (MỚI, 12/2026 — TỔNG QUÁT HOÁ kkPeriodSelectableDepts() cũ, theo phát hiện khi trả
// lời câu hỏi người dùng "được phân quyền siêu thị nào thì vào sẽ nhìn được siêu thị đấy, đúng không?":
// ban đầu chỉ tính phạm vi kiemKePeriodCloseManage/kiemKePeriodReopenManage cho RIÊNG ô chọn Tab 1, nhưng
// Tab 1/5/6 dùng CHUNG đúng 1 biến kkPeriodDeptSelected (đổi ở đâu cũng đồng bộ cả module) — nên phải tính
// HỢP của CẢ 4 quyền theo siêu thị (kiemKePeriodCloseManage, kiemKePeriodReopenManage, kiemKeConfirmDo,
// kiemKeShelfLockManage), không chỉ 2 quyền của riêng Tab 1, nếu không người chỉ được gán Xác Nhận/Khoá
// Mở Khoá cho siêu thị khác sẽ không có cách nào chuyển ô "📍 Siêu thị:" sang đúng siêu thị đó — quyền có
// mà không dùng được trên giao diện. Trả về danh sách siêu thị người này được PHÉP chọn: admin -> mọi
// siêu thị; người thường -> đúng siêu thị của mình HỢP với phạm vi của CẢ 4 quyền trên (nếu có).
function kkSelectableDepts(user) {
  const allStores = (DB.stores || []).slice().sort((a, b) => a.localeCompare(b, 'vi'));
  if (user?.perms?.admin) return allStores;
  if (user?.perms?.kiemKePeriodReopenManage === true) return allStores;
  const scopes = [user?.perms?.kiemKePeriodCloseManage, user?.perms?.kiemKeConfirmDo, user?.perms?.kiemKeShelfLockManage];
  if (scopes.some(v => v && typeof v === 'object' && v.all)) return allStores;
  const extra = new Set();
  if (user?.dept) extra.add(user.dept);
  scopes.forEach(v => { if (v && typeof v === 'object' && Array.isArray(v.depts)) v.depts.forEach(d => extra.add(d)); });
  return allStores.filter(s => extra.has(s));
}
function kkEffectiveDept() {
  if (kkPeriodDeptSelected && kkSelectableDepts(currentUser).includes(kkPeriodDeptSelected)) return kkPeriodDeptSelected;
  return currentUser.dept;
}

// Online/Offline Kiểm Kê (12/2026, theo yêu cầu người dùng — xem docs/kiem-ke-kiem-soat-offline.md): mở
// BẤT KỲ sub-tab nào của Kiểm Kê đều tự nạp IndexedDB dùng chung với Kiểm Soát Hàng Hóa (hcrcShelfOfflineDb,
// CÙNG DB — không tạo DB riêng) + thử đồng bộ ngược hàng đợi quét/xác nhận còn tồn (nếu có mạng), HOÀN
// TOÀN ÂM THẦM (fire-and-forget), KHÔNG chặn vẽ giao diện ngay — mỗi hàm loadKkScanTab()/loadKkShelfConfigTab()/
// enterKkConfirmTab() tự await ensureShelfOfflineReady() riêng khi thật sự cần đọc cache (y hệt khuôn
// setVanHanhShelfSubTab() đã dùng cho Kiểm Soát Hàng Hóa).
function setKiemKeSubTab(tab) {
  // LỖI ĐÃ VÁ (11/2026, phát hiện qua phản hồi TRỰC TIẾP người dùng: "khi mà gom mã kiểm đếm và kiểm
  // soát ấy, thì phải có tồn kho rồi... và phải kéo xuống trình duyệt người dùng, thì lúc đấy offline
  // online mới hoạt động được"): ensureShelfSystemInventoryCacheLoaded() TRƯỚC ĐÂY chỉ được gọi lúc vào
  // ĐÚNG Tab 2/3/4 (loadKkScanTab()) — KHÔNG hề chạy khi vào Tab 1 "Kỳ Kiểm Kê" (màn đầu tiên mở module)
  // hay bất kỳ tab nào khác. Thiết bị CHƯA TỪNG vào Gom Mã/Kiểm Đếm/Kiểm Soát (hoặc "Ghi Nhận" bên Kiểm
  // Soát Hàng Hóa, dùng CHUNG cache) lúc còn mạng rồi mất mạng vào thẳng 1 trong 3 tab đó lần đầu sẽ có
  // cache rỗng hoàn toàn -> quét mã nào cũng không tra ra tên hàng. Nay tải trước (pre-warm) NGAY khi vào
  // module Kiểm Kê ở BẤT KỲ tab nào (cùng khuôn ensureShelfOfflineReady() ngay dưới) — không chờ tới lúc
  // vào đúng tab cần nó mới tải.
  // KHÔNG gác thêm quyền client nào ở đây (GET /api/shelf-stock/system-inventory không đòi quyền riêng,
  // chỉ cần đăng nhập) — gác bằng canCreateShelfRecordClient như "Ghi Nhận"/"Kiểm Tra Giá" bên Kiểm Soát
  // Hàng Hóa sẽ CHẶN NHẦM đúng đối tượng cần sửa nhất: nhân viên Kiểm Kê THUẦN (chỉ có kiemKeGomMaDo/
  // kiemKeKiemDemDo/kiemKeKiemSoatDo, không có shelfRecordCreate) sẽ không bao giờ pre-warm được — khớp
  // ĐÚNG cách loadKkScanTab() đã gọi hàm này từ trước (không kèm điều kiện quyền nào khác).
  ensureShelfSystemInventoryCacheLoaded();
  renderKkCurrentDeptBadge();
  (async () => { await ensureShelfOfflineReady(); renderKkOfflineModeBar(); trySyncPendingKkScans(); trySyncPendingKkConfirms(); })();
  const tabs = [
    ['PERIOD', 'kkPeriodWrap', 'btnKkSubPeriod', () => true],
    ['INVENTORY', 'kkInventoryWrap', 'btnKkSubInventory', canViewKkInventoryClient],
    ['GOMMA', 'kkGomMaWrap', 'btnKkSubGomMa', canDoStocktakeGomMaClient],
    ['KIEMDEM', 'kkKiemDemWrap', 'btnKkSubKiemDem', canDoStocktakeKiemDemClient],
    ['KIEMSOAT', 'kkKiemSoatWrap', 'btnKkSubKiemSoat', canDoStocktakeKiemSoatClient],
    ['SHELFCONFIG', 'kkShelfConfigWrap', 'btnKkSubShelfConfig', canSeeStocktakeShelfConfigTabClient],
    ['CONFIRM', 'kkConfirmWrap', 'btnKkSubConfirm', canSeeStocktakeConfirmTabClient],
    ['REPORT', 'kkReportWrap', 'btnKkSubReport', canViewStocktakeReportClient],
    ['USERACCESS', 'kkUserAccessWrap', 'btnKkSubUserAccess', canManageStocktakeUserAccessClient]
  ];
  const found = tabs.find(([key]) => key === tab);
  const stillAllowed = found && found[3](currentUser);
  if (!stillAllowed) {
    // CÙNG khuôn setVanHanhShelfSubTab() — không còn quyền ở tab đang chọn thì tự rơi về tab ĐẦU TIÊN
    // còn quyền (KHÔNG mặc định PERIOD cứng — PERIOD luôn allowFn=true nên vẫn sẽ là lựa chọn cuối cùng
    // nếu không còn tab nào khác, nhưng ưu tiên tab user THỰC SỰ thao tác được).
    const fallback = tabs.find(([, , , allowFn]) => allowFn(currentUser));
    tab = fallback ? fallback[0] : null;
  }
  activeKiemKeSubTab = tab;
  tabs.forEach(([key, wrapId, btnId, allowFn]) => {
    const isActive = key === tab;
    const visible = allowFn(currentUser);
    const wrap = document.getElementById(wrapId);
    if (wrap) wrap.classList.toggle('hidden', !isActive);
    const btn = document.getElementById(btnId);
    if (btn) btn.className = `px-3 py-1 rounded text-xs font-bold ${isActive ? 'bg-cyan-700 text-white' : 'bg-gray-200 text-gray-700'}` + (visible ? '' : ' hidden');
  });
  if (!tab) return;
  if (tab === 'PERIOD') loadKkPeriodSessions();
  else if (tab === 'INVENTORY') loadKkInventoryTab();
  else if (tab === 'USERACCESS') loadKkUserAccessTab();
  else if (tab === 'GOMMA') loadKkScanTab('GOMMA');
  else if (tab === 'KIEMDEM') loadKkScanTab('KIEMDEM');
  else if (tab === 'KIEMSOAT') loadKkScanTab('KIEMSOAT');
  else if (tab === 'SHELFCONFIG') loadKkShelfConfigTab();
  else if (tab === 'CONFIRM') enterKkConfirmTab();
  else if (tab === 'REPORT') enterKkReportTab();
}

// ===== Tab 8: Cấu Hình Người Dùng (12/2026) — allowlist TUYỆT ĐỐI theo (user × siêu thị × quầy kệ) =====
let kkUaAssignableUsers = []; // [{username, name, dept}]
let kkUaShelfLocationsForDept = []; // shelfLocations của ĐÚNG siêu thị đang chọn ở form gán quyền
let kkUaAccessList = []; // toàn bộ stocktakeUserAccess (để vẽ bảng danh sách)
let kkUaDeptSelected = ''; // MỚI, 12/2026 — thay cho đọc .value của <select id="kkUaDeptSelect"> cũ (đổi sang sdd*)

async function loadKkUserAccessTab() {
  const listBody = document.getElementById('kkUaListBody');
  if (listBody) listBody.innerHTML = '<p class="text-gray-400 text-sm">Đang tải...</p>';
  // Siêu thị — tái dùng DB.stores (danh mục chung, KHÔNG phải danh mục riêng của Kiểm Kê). ĐỔI sang sdd*
  // (12/2026, theo yêu cầu người dùng "chuyển hết sang dạng drop down searchable") — value===label (tên
  // siêu thị), kkUaDeptSelected giữ lựa chọn hiện tại thay cho đọc .value của <select> cũ.
  const deptInput = document.getElementById('kkUaDeptInput');
  if (deptInput) {
    const stores = (DB.stores || []).slice().sort((a, b) => a.localeCompare(b, 'vi'));
    sddSetOptions('kkUaDeptDropdown', stores);
    deptInput.value = '';
    kkUaDeptSelected = '';
  }
  try {
    const [usersRes, accessRes] = await Promise.all([
      fetch('/api/stocktake/assignable-users'),
      fetch('/api/stocktake/user-access')
    ]);
    if (usersRes.status === 401 || accessRes.status === 401) return handleSessionExpired();
    const usersBody = await usersRes.json().catch(() => ({}));
    const accessBody = await accessRes.json().catch(() => ({}));
    kkUaAssignableUsers = usersRes.ok ? (usersBody.items || []) : [];
    kkUaAccessList = accessRes.ok ? (accessBody.items || []) : [];
    // Ô tìm-kiếm-gõ-chọn người dùng (CLAUDE.md: KHÔNG dùng <datalist> gốc) — label "Tên (username) — Siêu thị hồ sơ".
    const ddItems = kkUaAssignableUsers.map(u => ({ value: u.username, label: `${u.name} (${u.username}) — ${u.dept || ''}` }));
    if (typeof sddSetOptions === 'function') sddSetOptions('kkUaUserDatalist', ddItems);
    renderKkUaList();
  } catch (err) {
    if (listBody) listBody.innerHTML = '<p class="text-red-600 text-sm">⛔ Không tải được danh sách — vui lòng thử lại.</p>';
  }
}

function onKkUaDeptInputChanged() {
  const raw = (document.getElementById('kkUaDeptInput')?.value || '').trim();
  const stores = (DB.stores || []);
  if (raw && !stores.includes(raw)) return;
  kkUaDeptSelected = raw;
  applyKkUaDeptSelection(raw);
}
async function applyKkUaDeptSelection(dept) {
  const box = document.getElementById('kkUaShelfCheckboxes');
  const filterInput = document.getElementById('kkUaShelfFilter');
  if (filterInput) filterInput.value = '';
  if (!dept) {
    kkUaShelfLocationsForDept = [];
    if (box) box.innerHTML = '<p class="text-gray-400 italic">Chọn siêu thị trước để hiện danh sách quầy kệ.</p>';
    return;
  }
  if (box) box.innerHTML = '<p class="text-gray-400 italic">Đang tải...</p>';
  // Tái dùng DB.kiemKeShelfLocations (danh mục quầy kệ RIÊNG của Kiểm Kê, 12/2026 — tách khỏi
  // DB.shelfLocations dùng chung với Kiểm Soát Hàng Hóa, đã ĐỒNG BỘ qua GET /api/data, không gọi route riêng).
  kkUaShelfLocationsForDept = (DB.kiemKeShelfLocations || []).filter(l => l.dept === dept && l.active !== false);
  renderKkUaShelfCheckboxes('');
}

function renderKkUaShelfCheckboxes(filterText) {
  const box = document.getElementById('kkUaShelfCheckboxes');
  if (!box) return;
  if (!kkUaShelfLocationsForDept.length) {
    box.innerHTML = '<p class="text-gray-400 italic">Siêu thị này chưa khai báo quầy kệ nào ở Kiểm Kê (vào sub-tab "🗄️ Cấu Hình Quầy Kệ" để thêm hoặc nhập Excel).</p>';
    return;
  }
  const q = stripVnDiacritics(String(filterText || '').trim().toLowerCase());
  const matches = kkUaShelfLocationsForDept.filter(l => !q || stripVnDiacritics(`${l.code} ${l.name}`.toLowerCase()).includes(q));
  box.innerHTML = matches.length
    ? matches.map(l => `<label class="flex items-center gap-1"><input type="checkbox" class="kk-ua-shelf-cb" value="${l.id}"> ${escapeHtml(l.code)} — ${escapeHtml(l.name)}</label>`).join('')
    : '<p class="text-gray-400 italic">Không tìm thấy quầy kệ khớp.</p>';
}

// Ô "Người dùng" lưu LABEL (vd "Nguyễn Văn A (nv1) — Siêu thị Quận 1") theo đúng cơ chế sddSetOptions()
// chung (input.value = item.label lúc chọn) — tra lại username thật bằng cách khớp ĐÚNG username có mặt
// trong label đó (an toàn hơn parse chuỗi bằng regex vì username không chứa ký tự "(", ")" ).
function resolveKkUaSelectedUsername() {
  const raw = document.getElementById('kkUaUserInput')?.value || '';
  const hit = kkUaAssignableUsers.find(u => raw === `${u.name} (${u.username}) — ${u.dept || ''}`);
  return hit ? hit.username : '';
}

async function submitKkUserAccess() {
  const username = resolveKkUaSelectedUsername();
  const dept = kkUaDeptSelected || '';
  const shelfLocationIds = Array.from(document.querySelectorAll('.kk-ua-shelf-cb:checked')).map(cb => Number(cb.value));
  const canGomMa = document.getElementById('kkUaCanGomMa')?.checked || false;
  const canKiemDem = document.getElementById('kkUaCanKiemDem')?.checked || false;
  const canKiemSoat = document.getElementById('kkUaCanKiemSoat')?.checked || false;
  if (!username) return alert('Vui lòng chọn đúng 1 người dùng từ danh sách gợi ý.');
  if (!dept) return alert('Vui lòng chọn siêu thị.');
  if (!shelfLocationIds.length) return alert('Vui lòng chọn ít nhất 1 quầy kệ.');
  if (!canGomMa && !canKiemDem && !canKiemSoat) return alert('Vui lòng chọn ít nhất 1 hành động (Gom Mã/Kiểm Đếm/Kiểm Soát).');
  try {
    const res = await fetch('/api/stocktake/user-access', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, dept, shelfLocationIds, canGomMa, canKiemDem, canKiemSoat })
    });
    if (res.status === 401) return handleSessionExpired();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return alert(data.error || 'Không lưu được quyền');
    kkUaAccessList = data.items || [];
    renderKkUaList();
    document.getElementById('kkUaUserInput').value = '';
    document.getElementById('kkUaCanGomMa').checked = false;
    document.getElementById('kkUaCanKiemDem').checked = false;
    document.getElementById('kkUaCanKiemSoat').checked = false;
    document.querySelectorAll('.kk-ua-shelf-cb:checked').forEach(cb => { cb.checked = false; });
  } catch (err) {
    alert('⛔ Không thể kết nối tới máy chủ');
  }
}

function renderKkUaList() {
  const body = document.getElementById('kkUaListBody');
  if (!body) return;
  if (!kkUaAccessList.length) {
    body.innerHTML = '<p class="text-gray-400 text-sm">Chưa gán quyền cho ai.</p>';
    return;
  }
  // Nhóm theo (username, dept) để hiện gọn — mỗi nhóm có thể nhiều dòng (nhiều quầy kệ khác nhau).
  const sorted = kkUaAccessList.slice().sort((a, b) => (a.username + a.dept).localeCompare(b.username + b.dept, 'vi'));
  body.innerHTML = sorted.map(a => {
    const u = kkUaAssignableUsers.find(x => x.username === a.username);
    const loc = (DB.kiemKeShelfLocations || []).find(l => l.id === a.shelfLocationId);
    const actions = [a.canGomMa && 'Gom Mã', a.canKiemDem && 'Kiểm Đếm', a.canKiemSoat && 'Kiểm Soát'].filter(Boolean).join(', ') || '(không có hành động nào)';
    return `<div class="flex items-center justify-between gap-2 border-b pb-1">
      <div class="min-w-0">
        <span class="font-semibold">${escapeHtml(u ? u.name : a.username)}</span>
        <span class="text-gray-500"> · ${escapeHtml(a.dept)} · ${escapeHtml(loc ? `${loc.code} — ${loc.name}` : 'Quầy kệ #' + a.shelfLocationId)}</span>
        <span class="text-gray-500"> · ${escapeHtml(actions)}</span>
      </div>
      <button type="button" data-op="deleteKkUserAccess" data-arg0="${a.id}" class="text-red-600 text-xs font-bold hover:underline shrink-0">🗑️ Xoá</button>
    </div>`;
  }).join('');
}

async function deleteKkUserAccess(id) {
  if (!confirm('Gỡ dòng cấu hình quyền này?')) return;
  try {
    const res = await fetch(`/api/stocktake/user-access/${id}`, { method: 'DELETE' });
    if (res.status === 401) return handleSessionExpired();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return alert(data.error || 'Không gỡ được');
    kkUaAccessList = kkUaAccessList.filter(a => a.id !== id);
    renderKkUaList();
  } catch (err) {
    alert('⛔ Không thể kết nối tới máy chủ');
  }
}

// ===== Tải Mẫu/Nhập Excel cho Tab 8 "Cấu Hình Người Dùng" (MỚI, 12/2026, theo yêu cầu người dùng: "mã
// nhân viên, siêu thị, quầy kệ, mapping vào") =====
async function downloadKiemKeUserAccessTemplate() {
  try {
    const res = await fetch('/api/stocktake/user-access/import-template');
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) { const body = await res.json().catch(() => ({})); return alert(body.error || 'Không thể tải file mẫu'); }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'Mau_Cau_Hinh_Nguoi_Dung_Kiem_Ke.xlsx'; link.click();
    URL.revokeObjectURL(url);
  } catch (err) { alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
}
function triggerKiemKeUserAccessImportPicker() {
  document.getElementById('kkUaImportFileInput')?.click();
}
async function onKiemKeUserAccessImportFileChosen(inputEl) {
  const file = inputEl?.files?.[0];
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  try {
    const res = await fetch('/api/stocktake/user-access/parse-import', { method: 'POST', body: fd });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(`⛔ ${body.error || 'Không đọc được file'}`); return; }
    const items = body.items || [];
    const validItems = items.filter(it => it.valid);
    if (!validItems.length) { alert(`File có ${items.length} dòng nhưng KHÔNG dòng nào hợp lệ:\n` + items.map(it => `- ${it.username || '(trống)'} / ${it.shelfCode || ''}: ${it.errors.join('; ')}`).join('\n')); return; }
    let okCount = 0;
    const failures = [];
    for (const it of validItems) {
      try {
        const res2 = await fetch('/api/stocktake/user-access', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: it.username, dept: it.dept, shelfLocationIds: [it.shelfLocationId], canGomMa: it.canGomMa, canKiemDem: it.canKiemDem, canKiemSoat: it.canKiemSoat })
        });
        const body2 = await res2.json().catch(() => ({}));
        if (res2.ok) { kkUaAccessList = body2.items || kkUaAccessList; okCount++; }
        else failures.push(`${it.username} / ${it.shelfCode}: ${body2.error || 'lỗi không rõ'}`);
      } catch (e) { failures.push(`${it.username} / ${it.shelfCode}: lỗi kết nối`); }
    }
    const skipped = items.length - validItems.length;
    let msg = `✅ Đã gán quyền ${okCount}/${items.length} dòng.`;
    if (skipped) msg += `\n${skipped} dòng bị bỏ qua lúc xem trước (lỗi dữ liệu).`;
    if (failures.length) msg += `\nKhông gán được:\n${failures.join('\n')}`;
    alert(msg);
    renderKkUaList();
  } catch (err) {
    alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`);
  } finally {
    if (inputEl) inputEl.value = '';
  }
}

// ===== Tab 2 "Gom Mã" + Tab 3 "Kiểm Đếm" — màn quét dùng CHUNG 1 bộ hàm, tham số hoá theo mode (12/2026)
// — đúng A5 "Luồng quét & gộp số lượng": BẮT BUỘC chọn Quầy Kệ (chỉ hiện quầy kệ user được allowlist cho
// đúng hành động, Tab 8) trước khi mở được ô quét, mọi lần quét sau tự vào đúng quầy kệ/kỳ đang chọn, mã
// vừa quét nhảy lên đầu danh sách (MRU — sort theo lastScannedAt, KHÔNG đổi khi sửa tay, xem lib/
// stocktakeEngine.js editCountValue()), sửa tay/xoá qua ô tìm kiếm riêng. Tab 4 "Kiểm Soát" (sẽ làm sau)
// dùng lại ĐÚNG bộ hàm này — chỉ thêm KIEMSOAT vào KK_SCAN_TAB_CONFIG khi tới lượt, không cần viết lại.
const KK_SCAN_TAB_CONFIG = Object.freeze({
  GOMMA: { apiMode: 'GOM_MA', prefix: 'kkGomMa', qtyField: 'slGomMa', loaiKyLabel: 'Gom Mã' },
  KIEMDEM: { apiMode: 'KIEM_DEM', prefix: 'kkKiemDem', qtyField: 'slKiemDem', loaiKyLabel: 'Kiểm Kê' },
  KIEMSOAT: { apiMode: 'KIEM_SOAT', prefix: 'kkKiemSoat', qtyField: 'slKiemSoat', loaiKyLabel: 'Kiểm Kê' }
});
// searchDropdownId (MỚI, 12/2026 — theo yêu cầu người dùng "lọc tìm kiếm theo mã sản phẩm... dạng drop
// list, searchable, gợi ý nhắc") — ô "🔎 Tìm theo mã/tên để sửa/xoá..." vốn đã là ô lọc văn bản tự do, nay
// thêm gợi ý tự nạp (sddSetOptions(), xem renderKkScanList() ngay dưới) từ ĐÚNG các mã đã quét ở quầy kệ
// đang chọn.
const KK_SCAN_SEARCH_DROPDOWN_ID = Object.freeze({ GOMMA: 'kkGomMaSearchDropdown', KIEMDEM: 'kkKiemDemSearchDropdown', KIEMSOAT: 'kkKiemSoatSearchDropdown' });
// dupMap (MỚI, 12/2026, theo yêu cầu người dùng: "có thể một mã nhưng nhiều dòng do khi quét mã nằm rải
// rác trên kệ và không cộng dồn khi ghi nhận ở các mục này... cho hiện một cột trùng mã") — Map maHang ->
// {count, sum}, tính từ TOÀN BỘ dòng của Kỳ đang chọn (MỌI quầy kệ, không chỉ quầy kệ đang xem — xem
// loadKkCrossShelfDupMap() ngay dưới loadKkScanCounts()), để phát hiện 1 mã hàng xuất hiện ở NHIỀU quầy
// kệ khác nhau trong CÙNG 1 kỳ (KHÔNG cộng dồn tự động giữa các quầy kệ, khác với trong CÙNG 1 quầy kệ —
// nơi submitKkScan()/upsertScanCount() đã tự cộng dồn đúng 1 dòng/mã hàng).
const kkScanState = {
  GOMMA: { shelves: [], selectedShelfId: null, session: null, counts: [], searchText: '', dupMap: new Map() },
  KIEMDEM: { shelves: [], selectedShelfId: null, session: null, counts: [], searchText: '', dupMap: new Map() },
  KIEMSOAT: { shelves: [], selectedShelfId: null, session: null, counts: [], searchText: '', dupMap: new Map() }
};

// Tải "Tồn Kho Hệ Thống" để tra mã quét — TÁI DÙNG shelfSystemInventoryCache đã có (dùng chung với "📷
// Ghi Nhận" ở Kiểm Soát Hàng Hóa, KHÔNG gọi route riêng) nhưng KHÔNG đụng tới
// renderShelfSystemInventoryPicker()/#srSystemInventoryPickerWrap (DOM của riêng Ghi Nhận) — nếu cache đã
// có (user đã từng vào Ghi Nhận trong phiên này) thì dùng luôn, chưa có thì tự tải lấy, không phụ thuộc
// thứ tự người dùng vào tab nào trước.
async function ensureShelfSystemInventoryCacheLoaded() {
  if (shelfSystemInventoryCache.length) return;
  try {
    const res = await shelfFetch('/api/shelf-stock/system-inventory');
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) return;
    const data = await res.json();
    shelfSystemInventoryCache = Array.isArray(data.rows) ? data.rows : [];
    cacheShelfSystemInventoryOffline(shelfSystemInventoryCache, data.capNhatLuc);
  } catch (err) {
    const cached = err instanceof TypeError ? getShelfSystemInventoryOfflineFallback() : null;
    if (cached) shelfSystemInventoryCache = cached.rows || [];
  }
}
// Tra mã vừa quét/gõ ra đúng mã hàng tồn kho hệ thống — thử theo Mã Vạch (kể cả dsMaVach) trước, rồi Mã
// Hàng nội bộ, rồi 6 số cuối (chỉ nhận khi khớp DUY NHẤT — khớp nhiều dòng thì coi là KHÔNG khớp, an toàn
// hơn đoán đại, giống applyShelfBarcodeMatch()).
function resolveKkScanItemFromCode(code) {
  const byVach = matchShelfSystemInventoryByMaVach(code);
  if (byVach) return byVach;
  const byMaHang = matchShelfSystemInventoryByMaHang(code);
  if (byMaHang) return byMaHang;
  const suffixResult = matchShelfSystemInventoryBySuffix(code);
  if (suffixResult?.unique) return suffixResult.unique;
  return null;
}

// kkShelfOptionLabel(l) — nhãn hiển thị DUY NHẤT dùng CẢ lúc render gợi ý (sddSetOptions()) LẪN lúc tra
// ngược lại đúng quầy kệ từ chữ đang gõ (applyKkScanShelfSelection(), khớp CHÍNH XÁC chuỗi) — tách thành
// 1 hàm để 2 nơi LUÔN đồng bộ tuyệt đối, không lệch nhau dù sửa sau này. KHÔNG escapeHtml() ở đây (khác
// hẳn bản <option> cũ) — đây là literal TEXT ghi vào input.value, sddRenderRows() (core.js) tự escapeHtml
// khi dựng HTML gợi ý, escape 2 lần sẽ hiện "&amp;" sai.
function kkShelfOptionLabel(l) {
  return `${l.kiemKeLocked ? '🔒 ' : ''}${l.dept} — ${l.code} — ${l.name}`;
}
async function loadKkScanTab(tabKey) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  await ensureShelfOfflineReady();
  await ensureShelfSystemInventoryCacheLoaded();
  const inputEl = document.getElementById(`${cfg.prefix}ShelfInput`);
  if (inputEl) { inputEl.value = ''; inputEl.placeholder = 'Đang tải quầy kệ...'; }
  st.offlineShelves = false;
  try {
    const res = await fetch(`/api/stocktake/my-shelf-locations?mode=${cfg.apiMode}`);
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    st.shelves = res.ok ? (body.items || []) : [];
    if (res.ok) {
      await cacheKkShelvesOffline(cfg.apiMode, st.shelves);
      // Chủ động tải trước trạng thái Kỳ/Khoá/Xác Nhận của TỪNG quầy kệ (ngầm, không await) — để đủ dữ
      // liệu chọn quầy kệ offline ngay cả khi người dùng CHƯA TỪNG tự bấm chọn quầy kệ đó lúc còn mạng
      // (xem docs/kiem-ke-kiem-soat-offline.md, Giai đoạn 1).
      prefetchKkSessionInfoForShelves(cfg.apiMode, st.shelves);
    }
  } catch (err) {
    if (err instanceof TypeError) {
      const cached = getKkShelvesOffline(cfg.apiMode);
      st.shelves = cached ? cached.items : [];
      st.offlineShelves = true;
      st.offlineShelvesCachedAt = cached ? cached.cachedAt : null;
    } else {
      st.shelves = [];
    }
  }
  renderKkScanShelfOptions(tabKey);
  // Giữ lựa chọn quầy kệ đang có (nếu còn hợp lệ) khi chuyển qua tab khác rồi quay lại — không bắt chọn
  // lại từ đầu vô lý. Gọi THẲNG applyKkScanShelfSelection() (KHÔNG qua onKkScanShelfInputChanged() — hàm
  // đó có gác "bỏ qua nếu trùng lựa chọn đang có", đúng cho luồng gõ nhưng sẽ VÔ TÌNH bỏ qua việc tải lại
  // mới nhất trạng thái Kỳ/Khoá/Xác Nhận mỗi lần quay lại tab).
  if (st.selectedShelfId && st.shelves.some(l => l.id === st.selectedShelfId)) {
    if (inputEl) inputEl.value = kkShelfOptionLabel(st.shelves.find(l => l.id === st.selectedShelfId));
    await applyKkScanShelfSelection(tabKey, st.selectedShelfId);
  } else {
    st.selectedShelfId = null;
    renderKkScanBoxLocked(tabKey, st.shelves.length ? '📍 Vui lòng chọn quầy kệ để bắt đầu quét.' : null);
  }
}

function renderKkScanShelfOptions(tabKey) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  const inputEl = document.getElementById(`${cfg.prefix}ShelfInput`);
  const dropdownId = `${cfg.prefix}ShelfDropdown`;
  if (!inputEl) return;
  if (!st.shelves.length) {
    inputEl.placeholder = '-- Bạn chưa được cấp quyền quầy kệ nào --';
    sddSetOptions(dropdownId, []);
  } else {
    const opts = st.shelves.slice().sort((a, b) => `${a.dept} ${a.code}`.localeCompare(`${b.dept} ${b.code}`, 'vi'));
    // kiemKeLocked (MỚI, 12/2026): danh sách quầy kệ (kể cả đọc từ cache offline) LUÔN giữ field này từ
    // shelfLocations gốc — đánh dấu 🔒 NGAY ở bước chọn (gợi ý sớm trước khi bấm), nhưng CỐ Ý KHÔNG chặn
    // gõ/chọn được (giữ nguyên hành vi/test cũ: chọn vẫn được, applyKkScanShelfSelection() mới chặn thật
    // + báo rõ lý do — chặn thật nằm ở đó + ở server, không phải ở việc ẩn gợi ý này).
    inputEl.placeholder = '-- Chọn quầy kệ --';
    sddSetOptions(dropdownId, opts.map(l => ({ value: l.id, label: kkShelfOptionLabel(l) })));
  }
  const noteEl = document.getElementById(`${cfg.prefix}OfflineNote`);
  if (noteEl) {
    const show = !!st.offlineShelves;
    noteEl.classList.toggle('hidden', !show);
    noteEl.textContent = show
      ? `🔌 Ngoại tuyến — danh sách quầy kệ lúc ${st.offlineShelvesCachedAt ? new Date(st.offlineShelvesCachedAt).toLocaleString('vi-VN') : '(không rõ)'}, có thể chưa phải mới nhất.`
      : '';
  }
}

function renderKkScanBoxLocked(tabKey, infoText) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const box = document.getElementById(`${cfg.prefix}ScanBox`);
  if (box) box.classList.add('hidden');
  const infoEl = document.getElementById(`${cfg.prefix}SessionInfo`);
  if (infoEl) infoEl.textContent = infoText == null ? '' : infoText;
  renderKkScanList(tabKey);
}
function renderKkScanBoxUnlocked(tabKey) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const box = document.getElementById(`${cfg.prefix}ScanBox`);
  if (box) box.classList.remove('hidden');
}

// onKkScanShelfInputChanged (MỚI, 12/2026, chuyển select→dropdown tìm-kiếm-gõ-chọn `sdd*` theo yêu cầu
// người dùng "chuyển hết sang dạng drop down searchable"): handler `data-op-input` thật của ô nhập liệu
// — widget sdd* chỉ ghi `input.value = label` khi chọn (xem chú thích `sddSetOptions()` ở core.js), KHÔNG
// có "value" riêng, nên phải tự dò ngược label hiện tại trong st.shelves để tìm lại đúng shelfId. Gõ dở/
// không khớp label nào → BỎ QUA, KHÔNG đổi trạng thái (an toàn hơn đổi nhầm sang quầy kệ khác giữa lúc
// đang gõ tìm).
function onKkScanShelfInputChanged(tabKey) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  const inputEl = document.getElementById(`${cfg.prefix}ShelfInput`);
  const raw = (inputEl?.value || '').trim();
  if (!raw) { applyKkScanShelfSelection(tabKey, 0); return; }
  const matched = (st.shelves || []).find(l => kkShelfOptionLabel(l) === raw);
  if (!matched) return;
  applyKkScanShelfSelection(tabKey, matched.id);
}

// applyKkScanShelfSelection (MỚI, 12/2026): toàn bộ logic GỐC của onKkScanShelfChanged (trước khi tách),
// chạy KHÔNG ĐIỀU KIỆN mỗi lần gọi — kể cả khi shelfId không đổi — vì loadKkScanTab() cần gọi lại hàm này
// để LUÔN tải mới trạng thái Kỳ/Khoá/Xác Nhận khi quay lại tab (không có gác "bỏ qua nếu trùng" ở đây,
// gác đó CHỈ nằm ở onKkScanShelfInputChanged() phía trên cho đúng luồng gõ/chọn).
async function applyKkScanShelfSelection(tabKey, shelfId) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  const inputEl = document.getElementById(`${cfg.prefix}ShelfInput`);
  // Nhắc nhở mềm (MỚI, 12/2026, theo yêu cầu người dùng — cân nhắc giữa Khóa Quầy Kệ IT quản lý VS để mở
  // hết: nếu KHÔNG dùng Khóa, vẫn muốn hạn chế làm dở nhiều quầy kệ cùng lúc) — quầy kệ ĐANG MỞ (chưa bị
  // khóa/xác nhận, nếu không đã không mở được ô quét) mà ĐÃ có số liệu quét thật (qty>0, không phải quầy
  // kệ trống chưa quét gì) nhưng CHƯA Xác Nhận, nay người dùng tự đổi sang quầy kệ KHÁC — hỏi lại 1 lần.
  // KHÔNG chặn cứng (khác hẳn Khóa Quầy Kệ) — chỉ nhắc, huỷ thì giữ nguyên quầy kệ cũ, đồng ý thì cho đổi
  // bình thường (người dùng vẫn toàn quyền quyết định, phù hợp khi IT chủ động chọn không dùng Khóa).
  // CHỈ hỏi khi chuyển sang 1 quầy kệ KHÁC thật sự (shelfId mới khác rỗng) — bỏ trống lựa chọn (đóng màn
  // quét lại, không chuyển sang làm quầy kệ nào khác) thì không cần nhắc, không phải tình huống "làm dở
  // nhiều quầy kệ cùng lúc".
  const previousShelfId = st.selectedShelfId;
  const previousHadUnconfirmedWork = previousShelfId && shelfId && previousShelfId !== shelfId && (st.counts || []).some(c => Number(c[cfg.qtyField]) > 0);
  if (previousHadUnconfirmedWork) {
    const prevLoc = (st.shelves || []).find(l => l.id === previousShelfId);
    const label = prevLoc ? `${prevLoc.code} — ${prevLoc.name}` : `#${previousShelfId}`;
    const ok = confirm(`⚠️ Quầy kệ "${label}" vừa thao tác CHƯA được Xác Nhận. Bạn có chắc muốn chuyển sang quầy kệ khác không?\n\n(Nên vào tab "✅ Xác Nhận" xác nhận xong quầy kệ này trước, để tránh làm dở nhiều quầy kệ cùng lúc.)`);
    if (!ok) { if (inputEl && prevLoc) inputEl.value = kkShelfOptionLabel(prevLoc); return; }
  }
  st.selectedShelfId = shelfId || null;
  st.session = null;
  st.counts = [];
  if (!shelfId) { renderKkScanBoxLocked(tabKey, '📍 Vui lòng chọn quầy kệ để bắt đầu quét.'); return; }
  const infoEl = document.getElementById(`${cfg.prefix}SessionInfo`);
  const offlineNoteEl = document.getElementById(`${cfg.prefix}OfflineNote`);
  if (infoEl) infoEl.textContent = 'Đang kiểm tra kỳ đang hoạt động...';
  let body, offline = false;
  try {
    const res = await fetch(`/api/stocktake/active-session-for-shelf?shelfLocationId=${shelfId}&mode=${cfg.apiMode}`);
    if (res.status === 401) return handleSessionExpired();
    body = await res.json().catch(() => ({}));
    if (!res.ok) { renderKkScanBoxLocked(tabKey, `⛔ ${body.error || 'Không kiểm tra được quyền/kỳ.'}`); return; }
    await cacheKkSessionInfoOffline(cfg.apiMode, shelfId, body);
  } catch (err) {
    if (!(err instanceof TypeError)) { renderKkScanBoxLocked(tabKey, '⛔ Lỗi tải thông tin kỳ — vui lòng thử lại.'); return; }
    // Mất mạng thật — dùng bản cache gần nhất của ĐÚNG quầy kệ này (tải sẵn lúc còn mạng, xem
    // prefetchKkSessionInfoForShelves()/cacheKkSessionInfoOffline()) — KHÔNG có cache thì báo rõ thay vì
    // coi như "chưa có kỳ" (dễ hiểu nhầm là lỗi nghiệp vụ).
    const cached = getKkSessionInfoOffline(cfg.apiMode, shelfId);
    if (!cached) {
      renderKkScanBoxLocked(tabKey, '⛔ Mất mạng và CHƯA có dữ liệu ngoại tuyến cho quầy kệ này — cần vào quầy kệ này ít nhất 1 lần lúc còn mạng trước.');
      return;
    }
    body = cached;
    offline = true;
  }
  st.session = body.session || null;
  // Khoá Quầy Kệ khi offline (MỚI, 12/2026, theo yêu cầu người dùng — xem docs/kiem-ke-kiem-soat-offline.md
  // "Khóa Quầy Kệ Khi Offline — Không Nên Vô Hiệu Hoàn Toàn"): LẤY GIAO (OR) khoá từ CẢ cache phiên quét
  // (body.shelfLocked, có thể đã cũ vài giờ) LẪN field kiemKeLocked trên chính dòng quầy kệ đang cache ở
  // st.shelves (có thể MỚI đồng bộ hơn, VD vừa tải lại Tab 2/3/4 sau khi IT khoá) — quầy kệ bị coi là khoá
  // nếu BẤT KỲ nguồn cache nào báo khoá, không chờ cả 2 đồng thuận (an toàn hơn, tránh lách khoá bằng cách
  // mất mạng đúng lúc 1 nguồn chưa kịp cập nhật).
  const shelfFromCache = (st.shelves || []).find(l => l.id === shelfId);
  const shelfLocked = !!(body.shelfLocked || shelfFromCache?.kiemKeLocked);
  if (offlineNoteEl) {
    offlineNoteEl.classList.toggle('hidden', !offline);
    offlineNoteEl.textContent = offline ? `🔌 Ngoại tuyến — dữ liệu quầy kệ này lúc ${body.cachedAt ? new Date(body.cachedAt).toLocaleString('vi-VN') : '(không rõ)'}, có thể chưa phải mới nhất.` : '';
  }
  if (shelfLocked) {
    renderKkScanBoxLocked(tabKey, '🔒 Quầy kệ này ĐANG BỊ KHOÁ bởi IT/Quản lý (Tab "🗄️ Cấu Hình Quầy Kệ") — liên hệ để được Mở Khoá trước khi thao tác.');
    return;
  }
  if (!st.session) {
    renderKkScanBoxLocked(tabKey, `⚠️ Siêu thị "${body.loc?.dept || ''}" chưa có kỳ ${cfg.loaiKyLabel} đang hoạt động — báo quản lý mở kỳ ở tab "📅 Kỳ Kiểm Kê".`);
    return;
  }
  // LỖI UX THẬT phát hiện qua audit chéo (11/2026): trước đây chỉ biết quầy kệ ĐÃ Xác Nhận (Lớp 4,
  // Tab 6) khi bấm "Thêm" thật và nhận lỗi 409 — nay server trả kèm `shelfConfirmed` ngay lúc chọn quầy
  // kệ, khoá/báo rõ NGAY thay vì mở ô quét cho người dùng quét xong mới biết không được việc.
  // shelfKiemSoatConfirmed (12/2026) — CÙNG cơ chế, riêng cho tab Kiểm Soát (trước đây Kiểm Soát không
  // có cờ khoá riêng theo từng quầy kệ, xem chú thích đầy đủ ở assertStocktakeScanAllowed()).
  if (body.shelfConfirmed) {
    // Vẫn tải lại danh sách đã quét trước đó để quản lý XEM được (tham khảo), chỉ khoá Ô QUÉT (không quét
    // thêm được) — không phải ẩn trắng toàn bộ nội dung đã có.
    await loadKkScanCounts(tabKey);
    renderKkScanBoxLocked(tabKey, `🔒 Quầy kệ này ĐÃ được Xác Nhận ở tab "✅ Xác Nhận" — không thể Kiểm Đếm tiếp (cần gỡ Xác Nhận trước nếu cần sửa).`);
    return;
  }
  if (body.shelfKiemSoatConfirmed) {
    await loadKkScanCounts(tabKey);
    renderKkScanBoxLocked(tabKey, `🔒 Quầy kệ này ĐÃ được Xác Nhận Kiểm Soát ở tab "✅ Xác Nhận" — không thể Kiểm Soát tiếp (cần gỡ Xác Nhận Kiểm Soát trước nếu cần sửa).`);
    return;
  }
  // shelfGomMaConfirmed (MỚI, 12/2026) — CÙNG cơ chế, riêng cho tab Gom Mã (trước đây Gom Mã hoàn toàn
  // không có cờ khoá nào, xem Lớp 4 nhánh GOM_MA ở assertStocktakeScanAllowed()).
  if (body.shelfGomMaConfirmed) {
    await loadKkScanCounts(tabKey);
    renderKkScanBoxLocked(tabKey, `🔒 Quầy kệ này ĐÃ được Xác Nhận Gom Mã ở tab "✅ Xác Nhận" — không thể Gom Mã tiếp (cần gỡ Xác Nhận Gom Mã trước nếu cần sửa).`);
    return;
  }
  if (infoEl) infoEl.textContent = `✅ Kỳ đang hoạt động: ${st.session.tenKy}`;
  renderKkScanBoxUnlocked(tabKey);
  await loadKkScanCounts(tabKey);
}

async function loadKkScanCounts(tabKey) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  if (!st.selectedShelfId || !st.session) { st.counts = []; renderKkScanList(tabKey); return; }
  // replacedFromServer: TRUE nếu st.counts vừa bị GHI ĐÈ bằng dữ liệu mới (thành công hoặc lỗi server
  // thật) — khi đó cần merge lại các lượt offline CÒN ĐANG CHỜ (xem chú thích LỖI ĐÃ VÁ bên dưới). FALSE
  // khi mất mạng thật (giữ NGUYÊN st.counts cũ, đã có sẵn các dòng pending từ trước) — merge lại trong
  // trường hợp này sẽ CỘNG DỒN NHẦM LẦN 2 vào đúng dòng đã có.
  let replacedFromServer = false;
  try {
    const res = await fetch(`/api/stocktake/counts?sessionId=${st.session.id}&shelfLocationId=${st.selectedShelfId}`);
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    st.counts = res.ok ? (body.items || []) : [];
    replacedFromServer = true;
  } catch (err) {
    // Mất mạng thật (MỚI, 12/2026): GIỮ NGUYÊN st.counts đang có (đã tải lúc còn mạng trước đó trong
    // CÙNG phiên trình duyệt này) thay vì xoá trắng — người dùng vẫn cần xem lại các mã đã quét để tiếp
    // tục quét thêm offline (xem submitKkScan()/applyOptimisticKkScan()). KHÔNG có gì để giữ (lần đầu vào
    // quầy kệ này đã mất mạng sẵn) thì vẫn là mảng rỗng như trước.
    if (!(err instanceof TypeError)) { st.counts = []; replacedFromServer = true; }
  }
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12/2026, phát hiện qua Playwright thao tác thực tế): nhánh tải mới ở
  // trên GHI ĐÈ NGUYÊN st.counts bằng dữ liệu server, xoá mất các dòng "optimistic" (id "offline_...",
  // xem applyOptimisticKkScanRow()) của những lượt quét KHÁC vẫn còn đang chờ đồng bộ — kịch bản thật:
  // 1 lượt đồng bộ NỀN (heartbeat 20s/sự kiện 'online', KHÔNG qua nút nên không bị khoá double-submit)
  // cho mã A đang chạy xong tự gọi lại hàm này, ngay lúc mã B vừa quét thêm (lúc bật Offline Thủ Công
  // hoặc mất mạng) chưa kịp đồng bộ — mã B "biến mất" khỏi danh sách hiển thị dù vẫn còn nguyên trong
  // hàng đợi/IndexedDB (không mất dữ liệu thật, chỉ sai hiển thị tạm thời, dễ khiến người dùng tưởng mất
  // mà quét lại thừa). Merge lại đúng các lượt CÒN ĐANG CHỜ của ĐÚNG quầy kệ/hành động đang xem — CHỈ khi
  // st.counts vừa được thay MỚI (replacedFromServer), tránh cộng dồn nhầm lần 2 ở nhánh mất mạng.
  if (replacedFromServer) {
    kkOfflinePendingScans
      .filter(p => p.mode === cfg.apiMode && p.shelfLocationId === st.selectedShelfId)
      .forEach(p => applyOptimisticKkScanRow(st, cfg, { maHang: p.maHang, tenHang: p.tenHang }, p.qty));
  }
  await loadKkCrossShelfDupMap(tabKey);
  renderKkScanList(tabKey);
}

// loadKkCrossShelfDupMap() (MỚI, 12/2026, theo yêu cầu người dùng "cho hiện một cột trùng mã và ghi số
// lượng dòng đang có mã bị trùng") — tải TOÀN BỘ dòng của kỳ đang chọn (KHÔNG lọc shelfLocationId, khác
// hẳn loadKkScanCounts() ở trên chỉ lấy đúng quầy kệ đang xem) để phát hiện 1 mã hàng có mặt ở NHIỀU quầy
// kệ khác nhau — mỗi quầy kệ 1 dòng riêng (upsertScanCount() chỉ cộng dồn trong CÙNG 1 quầy kệ, KHÔNG gộp
// giữa các quầy kệ khác nhau, đúng thực tế hàng hoá nằm rải rác nhiều kệ). Lỗi mạng/offline -> để dupMap
// RỖNG (chỉ là gợi ý tham khảo thêm, không phải dữ liệu bắt buộc phải có mới quét được — KHÔNG chặn luồng
// quét chính nếu tải lỗi).
async function loadKkCrossShelfDupMap(tabKey) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  if (!st.session) { st.dupMap = new Map(); return; }
  let allRows = [];
  try {
    const res = await fetch(`/api/stocktake/counts?sessionId=${st.session.id}`);
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    allRows = res.ok ? (body.items || []) : [];
  } catch (err) {
    st.dupMap = new Map();
    return;
  }
  const byMaHang = new Map();
  allRows.forEach(c => {
    const qty = Number(c[cfg.qtyField]) || 0;
    if (qty <= 0) return;
    const existing = byMaHang.get(c.maHang) || { count: 0, sum: 0 };
    existing.count += 1;
    existing.sum += qty;
    byMaHang.set(c.maHang, existing);
  });
  st.dupMap = byMaHang;
}

function offlineKeptMessage(saved, what) {
  return saved ? `✅ Đã giữ ${what} trên máy này. Đăng nhập lại rồi mở màn này là tự gửi, KHÔNG cần nhập lại.`
    : `⚠️ KHÔNG giữ được ${what}. Đăng nhập xong vui lòng nhập lại.`;
}
async function submitKkScan(tabKey) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  if (!st.selectedShelfId || !st.session) return alert('Vui lòng chọn quầy kệ (đã có kỳ đang hoạt động) trước khi quét.');
  const barcodeInput = document.getElementById(`${cfg.prefix}BarcodeInput`);
  const qtyInput = document.getElementById(`${cfg.prefix}QtyInput`);
  const raw = (barcodeInput?.value || '').trim();
  if (!raw) return alert('Vui lòng quét/gõ mã.');
  const qty = Number(qtyInput?.value || 1);
  if (!Number.isFinite(qty) || qty <= 0) return alert('Số lượng phải lớn hơn 0.');
  const resolved = resolveKkScanItemFromCode(raw);
  if (!resolved) return alert(`Không khớp tồn kho hệ thống với mã "${raw}" — vui lòng kiểm tra lại.`);
  // clientScanId (MỚI, 12/2026, theo yêu cầu người dùng — chống trùng khi đồng bộ offline/mạng chập chờn)
  // — sinh NGAY Ở ĐÂY (không phải chỉ lúc vào hàng đợi), dùng NGUYÊN VẸN cho MỌI lần gửi của đúng lượt
  // quét này (kể cả lượt gửi trực tuyến đầu tiên ngay dưới) — vì mất phản hồi (server đã xử lý xong,
  // client không biết) có thể xảy ra NGAY Ở LƯỢT ĐẦU, trước khi kịp biết là cần queue lại. Xem chú thích
  // đầy đủ ở upsertScanCount()/lib/stocktakeEngine.js.
  const clientScanId = `kk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const scanPayload = {
    sessionId: st.session.id, shelfLocationId: st.selectedShelfId, mode: cfg.apiMode,
    maHang: resolved.maHang, maVach: resolved.maVach || raw, tenHang: resolved.tenHang, qty, clientScanId
  };
  const finishInputReset = () => { if (barcodeInput) { barcodeInput.value = ''; barcodeInput.focus(); } if (qtyInput) qtyInput.value = '1'; };
  // "✈️ Offline thủ công" (MỚI, 12/2026, theo yêu cầu người dùng — mạng chập chờn: không muốn đợi 1 lượt
  // fetch() "treo" vài chục giây mới biết là lỗi, cũng không muốn tắt hẳn mạng điện thoại vì còn cần dùng
  // app khác) — bật thì BỎ QUA hẳn bước thử gửi trực tuyến, vào thẳng hàng đợi — dùng CHUNG đường đi với
  // nhánh mất mạng thật bên dưới (không viết logic mới), xem kkManualOfflineMode.
  if (kkManualOfflineMode) {
    const loc = (st.shelves || []).find(l => l.id === st.selectedShelfId);
    await queueKkScanOffline(scanPayload, loc ? `${loc.code} — ${loc.name}` : '');
    applyOptimisticKkScan(tabKey, resolved, qty);
    finishInputReset();
    return;
  }
  kkScansSendingNow.push(scanPayload);
  try {
    const res = await fetch('/api/stocktake/counts/scan', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(scanPayload)
    });
    if (res.status !== 401) kkScanSendingDone(clientScanId);
    if (res.status === 401) { // hết phiên: trang sẽ tải lại, giữ lượt quét này để tự gửi sau khi đăng nhập lại
      const loc = (st.shelves || []).find(l => l.id === st.selectedShelfId);
      const saved = await queueKkScanOffline(scanPayload, loc ? `${loc.code} — ${loc.name}` : '');
      return handleSessionExpired(offlineKeptMessage(saved, `lượt quét mã ${resolved.maHang}, SL ${qty}`));
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không ghi nhận được, vui lòng thử lại.'); return; }
    finishInputReset();
    await loadKkScanCounts(tabKey);
    // Tranh thủ đẩy nốt hàng đợi CŨ ngay khi vừa biết chắc đang có mạng (MỚI, 12/2026 — mạng chập chờn,
    // xem docs/kiem-ke-kiem-soat-offline.md) — không đợi tới nhịp heartbeat 20 giây tiếp theo mới đồng bộ.
    trySyncPendingKkScans();
  } catch (err) {
    if (!(err instanceof TypeError)) { alert('⛔ Không thể kết nối tới máy chủ.'); return; }
    // Mất mạng thật (MỚI, 12/2026) — ghi vào hàng đợi kkPendingScans thay vì báo lỗi mất lượt (xem
    // docs/kiem-ke-kiem-soat-offline.md) — cập nhật danh sách NGAY (optimistic, cộng dồn qty giống server
    // sẽ làm khi đồng bộ — xem upsertScanCount()/lib/stocktakeEngine.js) để người quét thấy ngay kết quả,
    // không phải đợi có mạng mới biết đã ghi hay chưa.
    const loc = (st.shelves || []).find(l => l.id === st.selectedShelfId);
    await queueKkScanOffline(scanPayload, loc ? `${loc.code} — ${loc.name}` : '');
    applyOptimisticKkScan(tabKey, resolved, qty);
    finishInputReset();
  } finally {
    kkScanSendingDone(clientScanId);
  }
}

// Cộng 1 lượt quét (CHƯA đồng bộ) vào ĐÚNG mảng st.counts đang có — tách riêng khỏi applyOptimisticKkScan()
// (LỖI ĐÃ VÁ, đợt audit chuyên sâu 12/2026) để loadKkScanCounts() cũng dùng lại được NGUYÊN logic này
// khi cần merge lại các lượt còn đang chờ đồng bộ sau khi tải mới `st.counts` từ server (xem chú thích ở
// loadKkScanCounts()) — tránh viết lặp lại đúng 2 nhánh "cộng dồn nếu đã có mã / thêm dòng mới" ở 2 nơi.
function applyOptimisticKkScanRow(st, cfg, resolved, qty) {
  const existing = st.counts.find(c => c.maHang === resolved.maHang);
  if (existing) {
    existing[cfg.qtyField] = (Number(existing[cfg.qtyField]) || 0) + qty;
    existing.lastScannedAt = new Date().toISOString();
  } else {
    st.counts.push({
      id: `offline_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      maHang: resolved.maHang, maVach: resolved.maVach || null, tenHang: resolved.tenHang, [cfg.qtyField]: qty,
      lastScannedAt: new Date().toISOString(), createdAt: new Date().toISOString()
    });
  }
}
// Cập nhật NGAY danh sách đang hiện (st.counts) sau khi ghi vào hàng đợi offline — CỘNG DỒN qty vào dòng
// mã hàng đã có (đúng hành vi upsertScanCount() server sẽ làm khi đồng bộ), hoặc thêm dòng mới nếu mã này
// chưa từng quét ở quầy kệ đang chọn. KHÔNG có `id` thật (server chưa cấp) — dùng id tạm bắt đầu bằng
// "offline_" để renderKkScanList() nhận diện dòng CHƯA đồng bộ (xem badge "⏳").
function applyOptimisticKkScan(tabKey, resolved, qty) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  applyOptimisticKkScanRow(st, cfg, resolved, qty);
  renderKkScanList(tabKey);
}

function renderKkScanList(tabKey) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  const listBody = document.getElementById(`${cfg.prefix}ListBody`);
  if (!listBody) return;
  // Gợi ý ô tìm theo mã/tên (MỚI, 12/2026) — nạp từ ĐÚNG các mã đã quét ở quầy kệ đang chọn, mỗi lần
  // danh sách đổi (quét thêm/sửa/xoá/đổi quầy kệ) — KHÔNG lọc theo searchText hiện tại (giữ nguyên toàn
  // bộ gợi ý để còn đổi sang mã khác, cùng lý do đã ghi ở populateShelfFilterSuggestions()).
  // LƯU Ý: nhãn gợi ý PHẢI khớp CHÍNH XÁC định dạng nối khoảng trắng dùng ở bộ lọc ngay dưới
  // (`${maHang} ${tenHang}`, KHÔNG gạch ngang "—") — cùng lỗi đã ghi chú ở populateShelfFilterSuggestions(),
  // dùng sai định dạng sẽ khiến bấm chọn 1 gợi ý lọc ra danh sách RỖNG ngay sau khi chọn.
  const dropdownId = KK_SCAN_SEARCH_DROPDOWN_ID[tabKey];
  if (dropdownId) {
    sddSetOptions(dropdownId, [...new Set(st.counts.map(c => `${c.maHang} ${c.tenHang || ''}`.trim()))].sort((a, b) => a.localeCompare(b, 'vi')));
  }
  const q = stripVnDiacritics(String(st.searchText || '').trim().toLowerCase());
  const filtered = st.counts.filter(c => !q || stripVnDiacritics(`${c.maHang} ${c.tenHang}`.toLowerCase()).includes(q));
  // MRU: mã vừa QUÉT (lastScannedAt) nhảy lên đầu — sửa tay (lastEditedAt) KHÔNG đổi vị trí, đúng A5.
  const sorted = filtered.slice().sort((a, b) => new Date(b.lastScannedAt || b.createdAt) - new Date(a.lastScannedAt || a.createdAt));
  if (!st.selectedShelfId) { listBody.innerHTML = ''; return; }
  // Hàng đợi quét offline CHƯA đồng bộ (MỚI, 12/2026) của ĐÚNG quầy kệ + hành động đang chọn — banner
  // riêng cho dòng bị SERVER TỪ CHỐI (lastError, VD quầy kệ bị Khoá/Xác Nhận ngay trong lúc offline, xem
  // trySyncPendingKkScans()) để người dùng biết rõ, không âm thầm mất.
  const pendingForShelf = kkOfflinePendingScans.filter(p => p.mode === cfg.apiMode && p.shelfLocationId === st.selectedShelfId);
  const rejectedForShelf = pendingForShelf.filter(p => p.lastError);
  const waitingCount = pendingForShelf.length - rejectedForShelf.length;
  const banners = (waitingCount > 0 ? `<p class="text-xs text-amber-600 font-semibold mb-1">⏳ ${waitingCount} lượt quét đang chờ đồng bộ (sẽ tự gửi khi có mạng lại).</p>` : '') +
    rejectedForShelf.map(p => `<p class="text-xs text-red-600 font-semibold mb-1 flex items-center justify-between gap-2">
      <span>⚠️ Mã "${escapeHtml(p.maHang)}" (SL ${p.qty}) bị từ chối khi đồng bộ: ${escapeHtml(p.lastError)}</span>
      <button type="button" data-op="removeKkPendingScanFromUI" data-arg0="${p.clientScanId}" class="shrink-0 text-xs underline">Xoá khỏi hàng đợi</button>
    </p>`).join('');
  if (!sorted.length) {
    listBody.innerHTML = banners + `<p class="text-gray-400 text-sm">${st.counts.length ? 'Không tìm thấy mã khớp tìm kiếm.' : 'Chưa quét mã nào ở quầy kệ này.'}</p>`;
    return;
  }
  // Tab 4 "Kiểm Soát" (A2: "chọn ra các mã cần kiểm tra kỹ") — hiện thêm cột SL Kiểm Đếm THAM KHẢO
  // (field slKiemDem, KHÔNG sửa được ở đây) để người soát so sánh ngay số đã đếm trước khi quyết định có
  // cần soát lại mã đó hay không — 2 tab Gom Mã/Kiểm Đếm không cần cột này.
  const showKiemDemRef = tabKey === 'KIEMSOAT';
  // Mã Vạch (MỚI, 11/2026, theo yêu cầu người dùng: "ở tất cả các tab của kiểm kê thì phải riêng phần
  // mã thì có hai mã nhé, là mã vạch và mã nội bộ... bắt buộc phải có hai cột đấy") — c.maVach đã có sẵn
  // trên mỗi dòng stocktakeCounts (ghi lại từ lúc quét, xem upsertScanCount()/submitKkScan()), chỉ cần
  // thêm cột hiển thị, không cần tính toán gì thêm.
  // Trùng Mã (MỚI, 12/2026, theo yêu cầu người dùng — xem loadKkCrossShelfDupMap() ở trên) — 1 mã hàng
  // xuất hiện ở NHIỀU quầy kệ khác nhau trong CÙNG kỳ này (hàng rải rác nhiều kệ, KHÔNG tự cộng dồn giữa
  // các quầy kệ) sẽ hiện "N dòng • Tổng X" ở MỖI dòng liên quan, để người quét/soát biết còn những quầy
  // kệ khác cũng đang có mã này — không phải lỗi nhập trùng, chỉ là thông tin tham khảo thêm.
  listBody.innerHTML = banners + `<table class="w-full text-xs"><thead><tr class="text-left text-gray-500 border-b">
    <th class="py-1 pr-2">Mã Hàng</th><th class="pr-2">Mã Vạch</th><th>Tên</th>${showKiemDemRef ? '<th class="text-right pr-2">SL Kiểm Đếm</th>' : ''}<th class="text-right pr-2">SL${showKiemDemRef ? ' Soát' : ''}</th><th class="pr-2">Trùng Mã</th><th></th></tr></thead><tbody>` +
    sorted.map(c => {
      // Dòng CHƯA đồng bộ (id tạm "offline_...", xem applyOptimisticKkScan()) — CHỈ XEM, không sửa/xoá
      // trực tiếp được (chưa có id thật từ server) — chờ đồng bộ xong (trySyncPendingKkScans() sẽ tải lại
      // đúng id thật) mới sửa/xoá như bình thường.
      const pending = String(c.id).startsWith('offline_');
      const qtyCell = pending
        ? `<span class="text-amber-600 font-semibold" title="Chưa đồng bộ">⏳ ${Number(c[cfg.qtyField]) || 0}</span>`
        : `<input type="number" min="0" value="${Number(c[cfg.qtyField]) || 0}" data-op-change="editKkScanCount" data-arg0="${tabKey}" data-arg1="${c.id}" data-arg-value="2" class="w-16 border rounded px-1 py-0.5 text-right">`;
      const dup = st.dupMap.get(c.maHang);
      const dupCell = (dup && dup.count > 1)
        ? `<span class="text-amber-700 font-semibold" title="Mã này có mặt ở ${dup.count} quầy kệ khác nhau trong kỳ này">⚠️ ${dup.count} dòng • Tổng ${dup.sum}</span>`
        : '—';
      return `<tr class="border-b last:border-0${pending ? ' bg-amber-50' : ''}">
      <td class="py-1 pr-2 font-mono">${escapeHtml(c.maHang)}</td>
      <td class="pr-2 font-mono">${escapeHtml(c.maVach || '—')}</td>
      <td>${escapeHtml(c.tenHang || '')}</td>
      ${showKiemDemRef ? `<td class="text-right text-gray-500 pr-2">${Number(c.slKiemDem) || 0}</td>` : ''}
      <td class="text-right pr-2">${qtyCell}</td>
      <td class="pr-2">${dupCell}</td>
      <td class="text-right">${pending ? '' : `<button type="button" data-op="deleteKkScanCount" data-arg0="${tabKey}" data-arg1="${c.id}" class="text-red-600 hover:underline">🗑️</button>`}</td>
    </tr>`;
    }).join('') + '</tbody></table>';
}

// Nút "Xoá khỏi hàng đợi" trên banner mã bị từ chối (xem renderKkScanList()) — xoá HẲN lượt quét đó khỏi
// hàng đợi kkPendingScans (KHÔNG gửi lại lên server nữa) — dùng cho trường hợp lỗi không thể tự khắc phục
// (VD kỳ đã đổi) mà người dùng xác nhận bỏ qua lượt quét này.
async function removeKkPendingScanFromUI(clientScanId) {
  if (!confirm('Xoá lượt quét này khỏi hàng đợi? (Sẽ KHÔNG gửi lên server nữa)')) return;
  await removeKkPendingScan(clientScanId);
  Object.keys(kkScanState).forEach(tabKey => { if (kkScanState[tabKey].selectedShelfId) renderKkScanList(tabKey); });
}

function onKkScanSearchInput(tabKey, text) {
  kkScanState[tabKey].searchText = text || '';
  renderKkScanList(tabKey);
}

async function editKkScanCount(tabKey, id, newQtyStr) {
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  const st = kkScanState[tabKey];
  const qty = Number(newQtyStr);
  if (!Number.isFinite(qty) || qty < 0) { alert('Số lượng phải là số không âm.'); await loadKkScanCounts(tabKey); return; }
  try {
    const res = await fetch(`/api/stocktake/counts/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: cfg.apiMode, qty })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không sửa được, vui lòng thử lại.'); }
  } catch (err) {
    alert('⛔ Không thể kết nối tới máy chủ.');
  }
  await loadKkScanCounts(tabKey);
}

async function deleteKkScanCount(tabKey, id) {
  if (!confirm('Xoá dòng kiểm kê này?')) return;
  const cfg = KK_SCAN_TAB_CONFIG[tabKey];
  try {
    const res = await fetch(`/api/stocktake/counts/${id}?mode=${cfg.apiMode}`, { method: 'DELETE' });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không xoá được, vui lòng thử lại.'); }
  } catch (err) {
    alert('⛔ Không thể kết nối tới máy chủ.');
  }
  await loadKkScanCounts(tabKey);
}

// ===== Tab 5 "Cấu Hình Quầy Kệ" — danh mục quầy kệ RIÊNG của Kiểm Kê (ĐỔI, 12/2026, theo yêu cầu người
// dùng: "Kiểm Kê không dùng chung quầy kệ với Kiểm Soát Hàng Hóa, phải định nghĩa quầy kệ riêng" — TRƯỚC
// ĐÂY tab này chỉ XEM, dùng chung danh mục shelfLocations của Kiểm Soát Hàng Hóa qua link "Mở Quản Lý
// Quầy Kệ →"). Giờ có CRUD + Tải Mẫu/Nhập/Xuất Excel riêng (DB.kiemKeShelfLocations, đồng bộ qua
// GET /api/data + tự cập nhật thẳng mảng sau mỗi Thêm/Sửa/Xoá/Khoá-Mở Khoá, KHÔNG gọi lại route list). =====
// Bộ lọc (MỚI, 12/2026, theo yêu cầu người dùng — xem CLAUDE.md "Bộ lọc tìm kiếm MỚI từ nay") — 2 trường
// Quầy Kệ (sdd, lọc mã/tên) + Trạng Thái (sdd, giá trị cố định "Đang hoạt động"/"Ngừng hoạt động"). TRƯỚC
// ĐÂY danh sách CHỈ hiện quầy active!==false (ẩn hẳn quầy ngừng hoạt động, không cách nào xem lại) — nay
// hiện CẢ 2 loại khi KHÔNG lọc Trạng Thái, để trường lọc này có ý nghĩa thật (chọn đúng 1 trạng thái mới
// thu hẹp), đồng thời thêm cột "Trạng Thái" vào bảng cho rõ.
let kkShelfConfigFilters = { shelf: '', status: '' };
let _kkShelfConfigFilterCollapsed = true;
const KK_SHELF_CONFIG_STATUS_LABELS = { active: 'Đang hoạt động', inactive: 'Ngừng hoạt động' };
function applyKkShelfConfigFilterPanelState() {
  const panel = document.getElementById('kkShelfConfigFilterPanel');
  const btn = document.getElementById('btnToggleKkShelfConfigFilter');
  if (!panel) return;
  panel.classList.toggle('hidden', _kkShelfConfigFilterCollapsed);
  if (btn) btn.textContent = _kkShelfConfigFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleKkShelfConfigFilterPanel() {
  _kkShelfConfigFilterCollapsed = !_kkShelfConfigFilterCollapsed;
  applyKkShelfConfigFilterPanelState();
}
function onKkShelfConfigFilterChanged() {
  kkShelfConfigFilters = {
    shelf: document.getElementById('kkscfShelf')?.value.trim() || '',
    status: document.getElementById('kkscfStatus')?.value.trim() || ''
  };
  renderKkShelfConfigList();
}
function clearKkShelfConfigFilters() {
  ['kkscfShelf', 'kkscfStatus'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  kkShelfConfigFilters = { shelf: '', status: '' };
  renderKkShelfConfigList();
}
// kkShelfLockSelected (MỚI, 12/2026) — chọn nhiều quầy kệ để Khoá/Mở Khoá hàng loạt (khung CHỈ hiện cho
// canManageStocktakeShelfLockClient()), reset mỗi lần vào lại Tab 5.
let kkShelfLockSelected = new Set();
// renderKkShelfConfigDeptRow() (MỚI, 12/2026, theo yêu cầu người dùng — "Admin phải chọn siêu thị... lúc
// ấy siêu thị nào thì hiện quầy kệ của siêu thị đấy, sau đó mới tìm kiếm quầy kệ và khoá/mở khoá"): TRƯỚC
// ĐÂY Tab 5 CHỈ hiện tên siêu thị dạng chữ (đọc từ kkPeriodDeptSelected đã chọn Ở TAB 1), admin muốn đổi
// siêu thị phải rời sang Tab 1 rồi quay lại — nay thêm thẳng 1 ô chọn NGAY tại Tab 5 (CÙNG biến
// kkPeriodDeptSelected dùng chung với Tab 1 qua kkEffectiveDept(), đổi ở tab nào cũng đồng bộ 2 chiều),
// để trọn quy trình "chọn siêu thị -> hiện quầy kệ đúng siêu thị đó -> tìm kiếm -> Khoá/Mở Khoá" nằm gọn
// trong 1 màn, không phải nhảy tab. Dùng ô tìm-kiếm-gõ-chọn sdd (KHÔNG phải <select> thường — người dùng
// xác nhận rõ 12/2026: "siêu thị dài mà select, mình lựa chọn theo kiểu tìm kiếm gợi ý") — KHÁC Tab 1
// "Kỳ Kiểm Kê" (renderKkPeriodDeptRow() vẫn giữ nguyên <select> cũ, ĐÃ có 2 bộ test Playwright dùng
// page.selectOption() trên đó — cố ý KHÔNG đổi để tránh phá test đang pass, đúng phạm vi người dùng yêu
// cầu CHỈ riêng màn Khoá/Mở Khoá này).
// renderKkShelfConfigDeptRow() — 12/2026, ĐỔI từ "CHỈ admin" sang dùng kkSelectableDepts() (dùng CHUNG
// kkPeriodDeptSelected với Tab 1 — xem chú thích kkSelectableDepts()): người thường được gán phạm vi
// kiemKeShelfLockManage/kiemKeConfirmDo/kiemKePeriodCloseManage/kiemKePeriodReopenManage cho siêu thị
// KHÁC siêu thị mình giờ cũng thấy được ô chọn này để chuyển sang đúng siêu thị được gán.
function renderKkShelfConfigDeptRow() {
  const row = document.getElementById('kkShelfConfigDeptRow');
  if (!row) return;
  const stores = kkSelectableDepts(currentUser);
  if (stores.length > 1) {
    if (!kkPeriodDeptSelected || !stores.includes(kkPeriodDeptSelected)) kkPeriodDeptSelected = stores.includes(currentUser.dept) ? currentUser.dept : stores[0];
    row.innerHTML = `<label class="font-semibold">📍 Siêu thị:</label>
      <input id="kkShelfConfigDeptInput" value="${escapeHtml(kkPeriodDeptSelected)}" data-sdd-list="kkShelfConfigDeptDropdown" data-op-input="onKkShelfConfigDeptInputChanged" placeholder="Gõ tên siêu thị..." autocomplete="off" class="border rounded px-2 py-1 w-64">
      <div id="kkShelfConfigDeptDropdown" class="hidden sdd-dropdown" data-sdd-dropdown></div>`;
    sddSetOptions('kkShelfConfigDeptDropdown', stores);
  } else {
    kkPeriodDeptSelected = stores[0] || currentUser.dept || '';
    row.innerHTML = `<label class="font-semibold">📍 Siêu thị:</label> <span>${escapeHtml(kkPeriodDeptSelected)}</span>`;
  }
  // LỖI ĐÃ VÁ (12/2026, phát hiện qua ảnh demo: badge "📍 Bạn đang ở Siêu Thị" hiện SAI "Quản trị" (dept
  // hồ sơ admin) dù ô chọn ngay dưới đã hiện đúng "Siêu thị Quận 1") — renderKkCurrentDeptBadge() gọi ở
  // ĐẦU setKiemKeSubTab() chạy TRƯỚC khi hàm này kịp gán giá trị MẶC ĐỊNH đầu tiên cho kkPeriodDeptSelected
  // (ban đầu rỗng ''), nên badge bị lố 1 nhịp. Gọi lại NGAY TẠI ĐÂY (nơi DUY NHẤT gán giá trị mặc định cho
  // kkPeriodDeptSelected của Tab 5) để LUÔN khớp đúng, không chỉ khi người dùng chủ động đổi.
  renderKkCurrentDeptBadge();
}
// onKkShelfConfigDeptInputChanged() — CHỈ đổi siêu thị khi giá trị gõ KHỚP CHÍNH XÁC 1 siêu thị người này
// ĐƯỢC PHÉP chọn (kkSelectableDepts(), KHÔNG phải DB.stores suông — tránh gõ đúng tên 1 siêu thị có thật
// nhưng ngoài phạm vi được gán) — gõ dở dang/sai chính tả thì GIỮ NGUYÊN siêu thị đang chọn (không tự đổi
// sang rỗng/sai), tránh mất trạng thái khi đang gõ tìm.
function onKkShelfConfigDeptInputChanged() {
  const input = document.getElementById('kkShelfConfigDeptInput');
  const raw = (input?.value || '').trim();
  const stores = kkSelectableDepts(currentUser);
  if (!stores.includes(raw) || raw === kkPeriodDeptSelected) return;
  kkPeriodDeptSelected = raw;
  renderKkCurrentDeptBadge();
  kkShelfLockSelected = new Set();
  clearKkShelfConfigFilters();
}
function loadKkShelfConfigTab() {
  renderKkShelfConfigDeptRow();
  kkShelfLockSelected = new Set();
  clearKkShelfConfigFilters();
  sddSetOptions('kkscfStatusDropdown', Object.values(KK_SHELF_CONFIG_STATUS_LABELS));
  // Ẩn "+ Thêm Quầy Kệ"/"Tải Mẫu Excel"/"Nhập Excel" cho người CHỈ có kiemKeShelfLockManage (không có
  // kiemKeShelfConfigManage) — phát hiện khi audit 3 vai trò trước merge (12/2026): Tab 5 nay mở cổng vào
  // cho CẢ 2 quyền (canSeeStocktakeShelfConfigTabClient), nhưng 3 khung này vẫn là HTML tĩnh không điều
  // kiện, bấm vào chỉ nhận 403 từ server (requireKiemKeShelfConfigManage) — không phải lỗ hổng bảo mật,
  // nhưng gây nhầm "tưởng có quyền mà không làm được" cho IT chỉ được giao Khoá/Mở Khoá. "📊 Xuất Excel"
  // GIỮ hiện cho cả 2 (chỉ xuất lại đúng dữ liệu họ ĐÃ xem được, không cần quyền CRUD riêng).
  const canManage = canManageStocktakeShelfConfigClient(currentUser);
  document.getElementById('kkShelfConfigAddForm')?.classList.toggle('hidden', !canManage);
  document.getElementById('kkShelfConfigImportBar')?.classList.toggle('hidden', !canManage);
}
let editingKkShelfLocationId = null;
function renderKkShelfConfigList() {
  const listBody = document.getElementById('kkShelfConfigListBody');
  if (!listBody) return;
  const dept = kkEffectiveDept();
  const allForDept = (DB.kiemKeShelfLocations || []).filter(l => l.dept === dept);
  sddSetOptions('kkscfShelfDropdown', [...new Set(allForDept.map(l => `${l.code} ${l.name}`))].sort((a, b) => a.localeCompare(b, 'vi')));
  const f = kkShelfConfigFilters;
  const items = allForDept.filter(l => {
    if (!shelfFilterTextMatch(`${l.code} ${l.name}`, f.shelf)) return false;
    if (f.status && shelfFilterTextMatch(KK_SHELF_CONFIG_STATUS_LABELS[l.active !== false ? 'active' : 'inactive'], f.status) === false) return false;
    return true;
  });
  const canManage = canManageStocktakeShelfConfigClient(currentUser);
  // canManageStocktakeShelfLockForDeptClient() CHỈ quyết định phạm vi SIÊU THỊ (fallback "đúng dept của
  // mình" khi KHÔNG có scope nào) — phải kết hợp canManageStocktakeShelfLockClient() trước để chặn đúng
  // người HOÀN TOÀN không có kiemKeShelfLockManage khỏi bị lọt qua nhánh fallback đó khi đang xem ĐÚNG
  // siêu thị của chính họ (CÙNG LỖI vừa vá ở updateKkConfirmAllVisibility() — xem chú thích ở đó).
  const canLock = canManageStocktakeShelfLockClient(currentUser) && canManageStocktakeShelfLockForDeptClient(currentUser, dept);
  const lockBulkBar = canLock ? `<div id="kkShelfLockBulkBar" class="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
    <label class="flex items-center gap-1.5 shrink-0">
      <input type="checkbox" data-op-change="toggleKkShelfLockSelectAll" data-arg-el="0">
      <span>Chọn tất cả</span>
    </label>
    <span data-role="count" class="text-gray-500 truncate flex-1 min-w-0"></span>
    <div class="flex gap-1.5 shrink-0">
      <button type="button" data-bulk-btn disabled data-op="bulkLockKkShelves" class="opacity-40 cursor-not-allowed px-2 py-1 rounded bg-red-600 text-white font-bold">🔒 Khoá Đã Chọn</button>
      <button type="button" data-bulk-btn disabled data-op="bulkUnlockKkShelves" class="opacity-40 cursor-not-allowed px-2 py-1 rounded bg-cyan-700 text-white font-bold">🔓 Mở Khoá Đã Chọn</button>
    </div>
  </div>` : '';
  if (!items.length) {
    listBody.innerHTML = lockBulkBar + `<p class="text-gray-400 text-sm">${(f.shelf || f.status) ? 'Không tìm thấy quầy kệ khớp bộ lọc.' : 'Siêu thị này chưa khai báo quầy kệ nào — dùng khung "+ Thêm Quầy Kệ" hoặc "📤 Nhập Excel" phía trên để thêm.'}</p>`;
    return;
  }
  listBody.innerHTML = lockBulkBar + `<table class="w-full text-xs"><thead><tr class="text-left text-gray-500 border-b">
    ${canLock ? '<th class="py-1"></th>' : ''}<th class="py-1">Mã</th><th>Tên</th><th>Trạng Thái</th><th>Khoá Kiểm Kê</th>${canManage ? '<th></th>' : ''}</tr></thead><tbody>` +
    items.map(l => {
      const active = l.active !== false;
      const locked = !!l.kiemKeLocked;
      const cb = canLock ? `<td class="py-1"><input type="checkbox" data-shelf-id="${l.id}" data-op-change="toggleKkShelfLockSelect" data-arg0="${l.id}" class="shrink-0"></td>` : '';
      const lockLabel = locked
        ? `<span class="text-red-700">🔒 Đã khoá${l.kiemKeLockedByName ? ` — ${escapeHtml(l.kiemKeLockedByName)}` : ''}</span>`
        : '<span class="text-gray-400">🔓 Đang mở</span>';
      if (canManage && editingKkShelfLocationId === l.id) {
        return `<tr class="border-b last:border-0 bg-cyan-50">
        ${cb}
        <td class="py-1"><input id="kkScEditCode_${l.id}" value="${escapeHtml(l.code)}" class="w-20 border rounded px-1 py-0.5 font-mono"></td>
        <td><input id="kkScEditName_${l.id}" value="${escapeHtml(l.name)}" class="w-full border rounded px-1 py-0.5"></td>
        <td><label class="flex items-center gap-1"><input type="checkbox" id="kkScEditActive_${l.id}" ${active ? 'checked' : ''}> Hoạt động</label></td>
        <td>${lockLabel}</td>
        <td class="whitespace-nowrap">
          <button type="button" data-op="saveKiemKeShelfLocationEdit" data-arg0="${l.id}" class="text-cyan-700 font-bold hover:underline mr-2">💾 Lưu</button>
          <button type="button" data-op="cancelKiemKeShelfLocationEdit" class="text-gray-500 hover:underline">✖ Huỷ</button>
        </td>
      </tr>`;
      }
      return `<tr class="border-b last:border-0">
      ${cb}
      <td class="py-1 font-mono">${escapeHtml(l.code)}</td>
      <td>${escapeHtml(l.name)}</td>
      <td>${active ? '<span class="text-green-700">● Đang hoạt động</span>' : '<span class="text-gray-400">● Ngừng hoạt động</span>'}</td>
      <td>${lockLabel}</td>
      ${canManage ? `<td class="whitespace-nowrap">
        <button type="button" data-op="enterKiemKeShelfLocationEditMode" data-arg0="${l.id}" class="text-cyan-700 font-bold hover:underline mr-2">✏️ Sửa</button>
        <button type="button" data-op="deleteKiemKeShelfLocationClick" data-arg0="${l.id}" class="text-red-600 font-bold hover:underline">🗑️ Xoá</button>
      </td>` : ''}
    </tr>`;
    }).join('') + '</tbody></table>';
  if (canLock) updateKkShelfLockBulkBarState();
}

// ===== CRUD thủ công + Tải Mẫu/Nhập/Xuất Excel cho kiemKeShelfLocations (MỚI, 12/2026) =====
async function submitKiemKeShelfLocation(e) {
  e.preventDefault();
  const dept = kkEffectiveDept();
  if (!dept) return alert('Vui lòng chọn siêu thị trước.');
  const codeInput = document.getElementById('kkScNewCode');
  const nameInput = document.getElementById('kkScNewName');
  const code = (codeInput?.value || '').trim();
  const name = (nameInput?.value || '').trim();
  if (!code) return alert('Vui lòng nhập Mã Quầy Kệ.');
  if (!name) return alert('Vui lòng nhập Tên Quầy Kệ.');
  try {
    const res = await fetch('/api/stocktake/shelf-locations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dept, code, name })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không thể thêm quầy kệ'}`);
    DB.kiemKeShelfLocations.unshift(body.item);
    if (codeInput) codeInput.value = '';
    if (nameInput) nameInput.value = '';
    renderKkShelfConfigList();
  } catch (err) {
    alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`);
  }
}
function enterKiemKeShelfLocationEditMode(idStr) {
  editingKkShelfLocationId = Number(idStr);
  renderKkShelfConfigList();
}
function cancelKiemKeShelfLocationEdit() {
  editingKkShelfLocationId = null;
  renderKkShelfConfigList();
}
async function saveKiemKeShelfLocationEdit(idStr) {
  const id = Number(idStr);
  const code = (document.getElementById(`kkScEditCode_${id}`)?.value || '').trim();
  if (!code) return alert('Vui lòng nhập Mã Quầy Kệ.');
  const name = (document.getElementById(`kkScEditName_${id}`)?.value || '').trim();
  if (!name) return alert('Vui lòng nhập Tên Quầy Kệ.');
  const active = !!document.getElementById(`kkScEditActive_${id}`)?.checked;
  try {
    const res = await fetch(`/api/stocktake/shelf-locations/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, name, active })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không thể lưu thay đổi'}`);
    const idx = (DB.kiemKeShelfLocations || []).findIndex(l => l.id === id);
    if (idx !== -1) DB.kiemKeShelfLocations[idx] = body.item;
  } catch (err) { return alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
  editingKkShelfLocationId = null;
  renderKkShelfConfigList();
}
async function deleteKiemKeShelfLocationClick(idStr) {
  const id = Number(idStr);
  const item = (DB.kiemKeShelfLocations || []).find(l => l.id === id);
  if (!item) return;
  if (!confirm(`⚠️ Xoá VĨNH VIỄN quầy kệ "${item.code} — ${item.name}" khỏi danh mục Kiểm Kê? Hành động KHÔNG hoàn tác được.`)) return;
  try {
    const res = await fetch(`/api/stocktake/shelf-locations/${id}`, { method: 'DELETE' });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không thể xoá'}`);
  } catch (err) { return alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
  const idx = (DB.kiemKeShelfLocations || []).findIndex(l => l.id === id);
  if (idx !== -1) DB.kiemKeShelfLocations.splice(idx, 1);
  renderKkShelfConfigList();
}
function exportKiemKeShelfLocationsExcel() {
  const dept = kkEffectiveDept();
  const items = (DB.kiemKeShelfLocations || []).filter(l => l.dept === dept);
  if (!items.length) return alert('Chưa có quầy kệ nào để xuất.');
  const columns = [
    { header: 'Mã Quầy Kệ', key: 'code', width: 18 }, { header: 'Tên Quầy Kệ', key: 'name', width: 32 },
    { header: 'Siêu Thị', key: 'dept', width: 28 }, { header: 'Trạng Thái', key: 'statusLabel', width: 16 },
    { header: 'Khoá Kiểm Kê', key: 'lockLabel', width: 16 }
  ];
  const rows = items.map(l => ({
    code: l.code, name: l.name, dept: l.dept,
    statusLabel: l.active !== false ? 'Đang hoạt động' : 'Ngừng hoạt động',
    lockLabel: l.kiemKeLocked ? 'Đã khoá' : 'Đang mở'
  }));
  downloadXlsxFromServer(`QuayKeKiemKe_${dept}.xlsx`, 'Quầy Kệ Kiểm Kê', columns, rows);
}
async function downloadKiemKeShelfLocationsTemplate() {
  try {
    const res = await fetch('/api/stocktake/shelf-locations/import-template');
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) { const body = await res.json().catch(() => ({})); return alert(body.error || 'Không thể tải file mẫu'); }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'Mau_Quay_Ke_Kiem_Ke.xlsx'; link.click();
    URL.revokeObjectURL(url);
  } catch (err) { alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
}
function triggerKiemKeShelfLocationsImportPicker() {
  document.getElementById('kkScImportFileInput')?.click();
}
async function onKiemKeShelfLocationsImportFileChosen(inputEl) {
  const file = inputEl?.files?.[0];
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  try {
    const res = await fetch('/api/stocktake/shelf-locations/parse-import', { method: 'POST', body: fd });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(`⛔ ${body.error || 'Không đọc được file'}`); return; }
    const items = body.items || [];
    const validItems = items.filter(it => it.valid);
    if (!validItems.length) { alert(`File có ${items.length} dòng nhưng KHÔNG dòng nào hợp lệ:\n` + items.map(it => `- ${it.code || '(trống)'}: ${it.errors.join('; ')}`).join('\n')); return; }
    let okCount = 0;
    const failures = [];
    for (const it of validItems) {
      try {
        const createRes = await fetch('/api/stocktake/shelf-locations', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dept: it.dept, code: it.code, name: it.name })
        });
        const createBody = await createRes.json().catch(() => ({}));
        if (createRes.ok) { DB.kiemKeShelfLocations.unshift(createBody.item); okCount++; }
        else failures.push(`${it.dept} / ${it.code}: ${createBody.error || 'lỗi không rõ'}`);
      } catch (e) { failures.push(`${it.dept} / ${it.code}: lỗi kết nối`); }
    }
    const skipped = items.length - validItems.length;
    let msg = `✅ Đã nhập ${okCount}/${items.length} dòng.`;
    if (skipped) msg += `\n${skipped} dòng bị bỏ qua lúc xem trước (lỗi dữ liệu).`;
    if (failures.length) msg += `\nKhông tạo được:\n${failures.join('\n')}`;
    alert(msg);
    renderKkShelfConfigList();
  } catch (err) {
    alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`);
  } finally {
    if (inputEl) inputEl.value = '';
  }
}
// toggleKkShelfLockSelect()/toggleKkShelfLockSelectAll()/updateKkShelfLockBulkBarState()/
// bulkLockKkShelves()/bulkUnlockKkShelves() (MỚI, 12/2026) — CÙNG khuôn bulk-select đã dùng ở Tab 6
// (kkConfirmSelected/toggleKkConfirmSelect...), áp dụng cho field MỚI `kiemKeLocked` qua 2 route riêng
// POST /api/stocktake/shelf-locations/lock|unlock (routes/stocktake.js).
function toggleKkShelfLockSelect(shelfLocationIdStr) {
  const sid = Number(shelfLocationIdStr);
  if (kkShelfLockSelected.has(sid)) kkShelfLockSelected.delete(sid); else kkShelfLockSelected.add(sid);
  updateKkShelfLockBulkBarState();
}
function toggleKkShelfLockSelectAll(el) {
  const listBody = document.getElementById('kkShelfConfigListBody');
  const checked = !!(el && el.checked);
  if (listBody) {
    listBody.querySelectorAll('input[type="checkbox"][data-shelf-id]').forEach((cbEl) => {
      cbEl.checked = checked;
      const sid = Number(cbEl.dataset.shelfId);
      if (checked) kkShelfLockSelected.add(sid); else kkShelfLockSelected.delete(sid);
    });
  }
  updateKkShelfLockBulkBarState();
}
function updateKkShelfLockBulkBarState() {
  const bar = document.getElementById('kkShelfLockBulkBar');
  if (!bar) return;
  const n = kkShelfLockSelected.size;
  const countEl = bar.querySelector('[data-role="count"]');
  if (countEl) countEl.textContent = n > 0 ? `Đã chọn ${n} quầy kệ` : '';
  bar.querySelectorAll('button[data-bulk-btn]').forEach((btn) => {
    btn.disabled = n === 0;
    btn.classList.toggle('opacity-40', n === 0);
    btn.classList.toggle('cursor-not-allowed', n === 0);
  });
}
async function bulkSetKkShelfLocked(locked) {
  const ids = Array.from(kkShelfLockSelected);
  if (!ids.length) return;
  const verb = locked ? 'Khoá' : 'Mở Khoá';
  if (!confirm(`${verb} ${ids.length} quầy kệ đã chọn? Khi khoá, không ai Gom Mã/Kiểm Đếm/Kiểm Soát được trên các quầy kệ này cho tới khi được Mở Khoá lại.`)) return;
  try {
    const res = await fetch(`/api/stocktake/shelf-locations/${locked ? 'lock' : 'unlock'}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shelfLocationIds: ids })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || `Không ${verb.toLowerCase()} được, vui lòng thử lại.`); return; }
    // Cập nhật thẳng DB.kiemKeShelfLocations tại chỗ (không cần tải lại cả trang) — items trả về từ
    // server đã là bản ghi MỚI NHẤT (kèm kiemKeLockedBy/Name/At nếu khoá).
    (body.items || []).forEach(updated => {
      const idx = (DB.kiemKeShelfLocations || []).findIndex(l => l.id === updated.id);
      if (idx !== -1) DB.kiemKeShelfLocations[idx] = updated;
    });
  } catch (err) {
    alert('⛔ Không thể kết nối tới máy chủ.'); return;
  }
  kkShelfLockSelected = new Set();
  renderKkShelfConfigList();
}
function bulkLockKkShelves() { return bulkSetKkShelfLocked(true); }
function bulkUnlockKkShelves() { return bulkSetKkShelfLocked(false); }
function goToShelfLocationsManagement() {
  // LỖI THẬT tự phát hiện lúc build demo: quyền Tab 5 Kiểm Kê (kiemKeShelfConfigManage) KHÔNG đảm bảo
  // user cũng có quyền quản lý Quầy Kệ thật ở Kiểm Soát Hàng Hóa (shelfLocationManage) — 2 quyền hoàn
  // toàn độc lập. Thiếu kiểm tra này, setVanHanhShelfSubTab('LOCATIONS') sẽ ÂM THẦM rơi về tab khác
  // (đúng cơ chế allowFn của nó) mà KHÔNG báo gì — đúng kiểu "nút hiện nhưng bấm không đúng việc" cần
  // tránh. Báo rõ ngay tại đây thay vì để người dùng tự hỏi vì sao bị "đá" sang màn khác.
  if (!canManageShelfLocationsClient(currentUser)) {
    alert('⛔ Bạn chưa có quyền "Quản Lý Danh Mục Quầy Kệ" ở Kiểm Soát Hàng Hóa — liên hệ quản trị hệ thống để được cấp thêm quyền này nếu cần thêm/sửa/xoá quầy kệ.');
    return;
  }
  setVanHanhSubTab('SHELF');
  setVanHanhShelfSubTab('LOCATIONS');
}

// ===== Tab 6 "Xác Nhận" (12/2026) — 4 khu vực độc lập, xem chú thích đầy đủ tại #kkConfirmWrap/
// kiemKeSection.html: (a) Xác Nhận Kiểm Đếm từng quầy kệ (ai có quyền Kiểm Đếm quầy kệ đó đều bấm được)
// khoá Kiểm Đếm tiếp trên quầy kệ đó — (b) Xác Nhận Kiểm Soát từng quầy kệ (ai có quyền Kiểm Soát quầy
// kệ đó đều bấm được, CHỈ hiện quầy đã có hoạt động Kiểm Soát thật) khoá Kiểm Soát tiếp trên quầy kệ đó,
// ĐỘC LẬP với (a) — thêm 12/2026 theo phản hồi người dùng: "không kiểm soát mà không xác nhận... có thể
// làm sai lệch số liệu nếu người ta cứ kiểm soát suốt", trước đây Kiểm Soát không khoá được theo từng
// quầy kệ, chỉ khoá chung khi cả Kỳ đã chốt — (c) Xác Nhận Gom Mã từng quầy kệ (MỚI, 12/2026, cùng lúc
// với Gỡ Xác Nhận hàng loạt — trước đây Gom Mã KHÔNG có khái niệm khoá/Xác Nhận nào), dùng ĐÚNG Kỳ Gom Mã
// riêng (selector riêng #kkConfirmGomMaSessionSelect, khác hẳn Kỳ Kiểm Kê của (a)/(b)), KHÔNG tham gia
// điều kiện đóng Kỳ ở (d) vì thuộc kỳ khác — (d) Xác Nhận Toàn Bộ Đợt (CHỈ kiemKeConfirmDo) đóng hẳn Kỳ
// Kiểm Kê, chỉ bấm được khi mọi quầy kệ đã Kiểm Đếm VÀ mọi quầy kệ đã Kiểm Soát đều đã Xác Nhận đúng
// phần của nó (quầy chưa từng ai Kiểm Soát thì không bắt buộc Xác Nhận Kiểm Soát). Cả 3 danh sách (a)/(b)/
// (c) đều có thêm checkbox chọn nhiều + nút "Xác Nhận Đã Chọn"/"Gỡ Xác Nhận Đã Chọn" (MỚI, 12/2026, theo
// yêu cầu người dùng "chọn nhiều quầy kệ... để xác nhận cũng như gỡ xác nhận") — dùng chung 1 cơ chế
// KK_CONFIRM_KIND/kkConfirmSelected bên dưới, KHÔNG đụng tới 4 hàm xác nhận/gỡ xác nhận ĐƠN LẺ đã có (vẫn
// giữ nguyên để giảm rủi ro hồi quy trên code đã test kỹ). =====
let kkConfirmSessionId = null;
let kkConfirmGomMaSessionId = null;
// kkConfirmActiveThongKe/kkConfirmActiveGomMa (MỚI, 12/2026, chuyển #kkConfirmSessionSelect/
// #kkConfirmGomMaSessionSelect sang sdd* theo yêu cầu người dùng): giữ ĐÚNG danh sách kỳ đang hoạt động
// vừa tải ở enterKkConfirmTab() — cần để dò ngược (gõ/chọn label "Tên Kỳ" -> tìm lại đúng session.id,
// vì widget sdd* chỉ ghi lại label, không có "value" riêng — xem chú thích sddSetOptions() ở core.js).
let kkConfirmActiveThongKe = [];
let kkConfirmActiveGomMa = [];
let kkConfirmCounts = [];
let kkConfirmConfirmations = [];
let kkConfirmSoatConfirmations = [];
let kkConfirmGomMaCounts = [];
let kkConfirmGomMaConfirmations = [];
// kkConfirmSelected — 1 Set riêng/loại, giữ danh sách shelfLocationId đang được tick chọn ở khung "Xác
// Nhận Đã Chọn"/"Gỡ Xác Nhận Đã Chọn" (MỚI, 12/2026). Reset mỗi lần vào lại Tab 6 (enterKkConfirmTab()).
let kkConfirmSelected = { KIEMDEM: new Set(), KIEMSOAT: new Set(), GOMMA: new Set() };
// kkConfirmFilters — bộ lọc "Quầy Kệ" + "Xác Nhận" MỚI (12/2026, theo yêu cầu người dùng, xem CLAUDE.md
// "Bộ lọc tìm kiếm MỚI từ nay") cho cả 3 danh sách — panel lọc là HTML TĨNH (kiemKeSection.html, KHÔNG
// render qua innerHTML như kkConfirmBulkBarHtml()) để không mất focus/giá trị đang gõ mỗi lần list render
// lại (đúng lý do panel "20 ghi nhận gần nhất" cũng đặt tĩnh trong fragment, xem CLAUDE.md).
let kkConfirmFilters = { KIEMDEM: { shelf: '', xacNhan: '' }, KIEMSOAT: { shelf: '', xacNhan: '' }, GOMMA: { shelf: '', xacNhan: '' } };
let kkConfirmFilterCollapsed = { KIEMDEM: true, KIEMSOAT: true, GOMMA: true };
const KK_XAC_NHAN_STATUS_LABELS = ['Đã xác nhận', 'Chưa xác nhận'];
const KK_CONFIRM_KIND = {
  KIEMDEM: {
    url: '/api/stocktake/shelf-confirmations',
    listBodyId: 'kkConfirmShelfListBody',
    bulkBarId: 'kkConfirmBulkBarKiemDem',
    filterPanelId: 'kkcfKiemDemPanel', filterToggleBtnId: 'btnToggleKkcfKiemDem',
    filterShelfInputId: 'kkcfKiemDemShelf', filterShelfDropdownId: 'kkcfKiemDemShelfDropdown',
    filterXacNhanInputId: 'kkcfKiemDemXacNhan', filterXacNhanDropdownId: 'kkcfKiemDemXacNhanDropdown',
    getSessionId: () => kkConfirmSessionId,
    getConfirmations: () => kkConfirmConfirmations,
    reload: () => loadKkConfirmTab(),
  },
  KIEMSOAT: {
    url: '/api/stocktake/shelf-kiem-soat-confirmations',
    listBodyId: 'kkConfirmSoatShelfListBody',
    bulkBarId: 'kkConfirmBulkBarKiemSoat',
    filterPanelId: 'kkcfKiemSoatPanel', filterToggleBtnId: 'btnToggleKkcfKiemSoat',
    filterShelfInputId: 'kkcfKiemSoatShelf', filterShelfDropdownId: 'kkcfKiemSoatShelfDropdown',
    filterXacNhanInputId: 'kkcfKiemSoatXacNhan', filterXacNhanDropdownId: 'kkcfKiemSoatXacNhanDropdown',
    getSessionId: () => kkConfirmSessionId,
    getConfirmations: () => kkConfirmSoatConfirmations,
    reload: () => loadKkConfirmTab(),
  },
  GOMMA: {
    url: '/api/stocktake/shelf-gom-ma-confirmations',
    listBodyId: 'kkConfirmGomMaShelfListBody',
    bulkBarId: 'kkConfirmBulkBarGomMa',
    filterPanelId: 'kkcfGomMaPanel', filterToggleBtnId: 'btnToggleKkcfGomMa',
    filterShelfInputId: 'kkcfGomMaShelf', filterShelfDropdownId: 'kkcfGomMaShelfDropdown',
    filterXacNhanInputId: 'kkcfGomMaXacNhan', filterXacNhanDropdownId: 'kkcfGomMaXacNhanDropdown',
    getSessionId: () => kkConfirmGomMaSessionId,
    getConfirmations: () => kkConfirmGomMaConfirmations,
    reload: () => loadKkConfirmGomMaTab(),
  },
};

function applyKkConfirmFilterPanelState(kind) {
  const cfg = KK_CONFIRM_KIND[kind];
  if (!cfg) return;
  const panel = document.getElementById(cfg.filterPanelId);
  const btn = document.getElementById(cfg.filterToggleBtnId);
  if (!panel) return;
  panel.classList.toggle('hidden', kkConfirmFilterCollapsed[kind]);
  if (btn) btn.textContent = kkConfirmFilterCollapsed[kind] ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleKkConfirmFilterPanel(kind) {
  kkConfirmFilterCollapsed[kind] = !kkConfirmFilterCollapsed[kind];
  applyKkConfirmFilterPanelState(kind);
}
function onKkConfirmFilterChanged(kind) {
  const cfg = KK_CONFIRM_KIND[kind];
  if (!cfg) return;
  kkConfirmFilters[kind] = {
    shelf: document.getElementById(cfg.filterShelfInputId)?.value.trim() || '',
    xacNhan: document.getElementById(cfg.filterXacNhanInputId)?.value.trim() || ''
  };
  renderKkConfirmFilteredList(kind);
}
function clearKkConfirmFilters(kind) {
  const cfg = KK_CONFIRM_KIND[kind];
  if (!cfg) return;
  [cfg.filterShelfInputId, cfg.filterXacNhanInputId].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  kkConfirmFilters[kind] = { shelf: '', xacNhan: '' };
  renderKkConfirmFilteredList(kind);
}
function renderKkConfirmFilteredList(kind) {
  if (kind === 'GOMMA') { renderKkConfirmGomMaShelfList(); return; }
  if (kind === 'KIEMSOAT') { renderKkConfirmSoatShelfList(); return; }
  renderKkConfirmShelfList();
}
// kkConfirmPopulateFilterSuggestions() — nạp gợi ý cho 2 ô lọc (Quầy Kệ: mã/tên các quầy kệ ĐANG hiện
// trong danh sách gốc trước khi lọc; Xác Nhận: 2 giá trị cố định) — gọi mỗi lần render (idempotent).
function kkConfirmPopulateFilterSuggestions(kind, rawShelfIds) {
  const cfg = KK_CONFIRM_KIND[kind];
  if (!cfg) return;
  const allLocations = DB.kiemKeShelfLocations || [];
  const labels = rawShelfIds.map(sid => { const loc = allLocations.find(l => l.id === sid); return loc ? `${loc.code} ${loc.name}` : null; }).filter(Boolean);
  sddSetOptions(cfg.filterShelfDropdownId, [...new Set(labels)].sort((a, b) => a.localeCompare(b, 'vi')));
  sddSetOptions(cfg.filterXacNhanDropdownId, KK_XAC_NHAN_STATUS_LABELS);
}
// kkConfirmFilterShelfIds() — áp dụng bộ lọc "Quầy Kệ"/"Xác Nhận" lên 1 mảng shelfLocationId ĐÃ tính sẵn
// (slKiemDem>0/slKiemSoat>0/slGomMa>0 ở từng renderKkConfirmXxxShelfList()) — dùng CHUNG cho cả 3 danh
// sách, KHÔNG đổi logic tính shelfIds gốc (CHỈ lọc bớt trên kết quả đó).
function kkConfirmFilterShelfIds(kind, shelfIds, confirmations) {
  const f = kkConfirmFilters[kind];
  if (!f || (!f.shelf && !f.xacNhan)) return shelfIds;
  const allLocations = DB.kiemKeShelfLocations || [];
  return shelfIds.filter(sid => {
    const loc = allLocations.find(l => l.id === sid);
    const label = loc ? `${loc.code} ${loc.name}` : `#${sid}`;
    if (f.shelf && !shelfFilterTextMatch(label, f.shelf)) return false;
    if (f.xacNhan) {
      const statusLabel = confirmations.some(c => c.shelfLocationId === sid) ? 'Đã xác nhận' : 'Chưa xác nhận';
      if (!shelfFilterTextMatch(statusLabel, f.xacNhan)) return false;
    }
    return true;
  });
}

async function enterKkConfirmTab() {
  kkConfirmSessionId = null;
  kkConfirmGomMaSessionId = null;
  kkConfirmSelected = { KIEMDEM: new Set(), KIEMSOAT: new Set(), GOMMA: new Set() };
  // Reset bộ lọc + về trạng thái THU GỌN mỗi lần vào lại Tab 6 (MỚI, 12/2026) — tránh giữ lọc cũ của lượt
  // xem trước gây hiểu nhầm "sao danh sách thiếu quầy kệ" khi quay lại tab.
  kkConfirmFilters = { KIEMDEM: { shelf: '', xacNhan: '' }, KIEMSOAT: { shelf: '', xacNhan: '' }, GOMMA: { shelf: '', xacNhan: '' } };
  kkConfirmFilterCollapsed = { KIEMDEM: true, KIEMSOAT: true, GOMMA: true };
  ['KIEMDEM', 'KIEMSOAT', 'GOMMA'].forEach(kind => {
    const cfg = KK_CONFIRM_KIND[kind];
    [cfg.filterShelfInputId, cfg.filterXacNhanInputId].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    applyKkConfirmFilterPanelState(kind);
  });
  const inputEl = document.getElementById('kkConfirmSessionInput');
  const gomMaInputEl = document.getElementById('kkConfirmGomMaSessionInput');
  const dept = kkEffectiveDept();
  try {
    // Luôn gửi ?dept= khi khác siêu thị của chính mình (KHÔNG còn chỉ riêng Admin) — người được gán
    // kiemKeConfirmDo cho siêu thị khác (qua kkSelectableDepts()) cũng cần xem đúng kỳ của siêu thị đó;
    // server GET /sessions tự gác lại đúng quyền (canConfirmStocktakeForDept) nên gửi thừa cũng an toàn.
    const url = dept !== currentUser.dept ? `/api/stocktake/sessions?dept=${encodeURIComponent(dept)}` : '/api/stocktake/sessions';
    const res = await fetch(url);
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    const sessions = res.ok ? (body.items || []) : [];
    kkConfirmActiveThongKe = sessions.filter(s => s.loaiKy === 'THONG_KE' && s.trangThai === 'DANG_HOAT_DONG');
    kkConfirmActiveGomMa = sessions.filter(s => s.loaiKy === 'GOM_MA' && s.trangThai === 'DANG_HOAT_DONG');
    if (inputEl) {
      sddSetOptions('kkConfirmSessionDropdown', kkConfirmActiveThongKe.map(s => ({ value: s.id, label: s.tenKy })));
      // Thường chỉ có ĐÚNG 1 kỳ Thống Kê "Đang hoạt động" / siêu thị (đúng ràng buộc Tab 1) — tự chọn
      // luôn cho đỡ phải bấm thêm 1 bước, vẫn để trống nếu chưa có kỳ nào.
      if (kkConfirmActiveThongKe.length === 1) {
        kkConfirmSessionId = kkConfirmActiveThongKe[0].id;
        inputEl.value = kkConfirmActiveThongKe[0].tenKy;
      } else {
        kkConfirmSessionId = null;
        inputEl.value = '';
      }
    }
    if (gomMaInputEl) {
      sddSetOptions('kkConfirmGomMaSessionDropdown', kkConfirmActiveGomMa.map(s => ({ value: s.id, label: s.tenKy })));
      if (kkConfirmActiveGomMa.length === 1) {
        kkConfirmGomMaSessionId = kkConfirmActiveGomMa[0].id;
        gomMaInputEl.value = kkConfirmActiveGomMa[0].tenKy;
      } else {
        kkConfirmGomMaSessionId = null;
        gomMaInputEl.value = '';
      }
    }
  } catch (err) {
    if (inputEl) inputEl.placeholder = '-- Lỗi tải danh sách kỳ --';
    if (gomMaInputEl) gomMaInputEl.placeholder = '-- Lỗi tải danh sách kỳ --';
  }
  await Promise.all([loadKkConfirmTab(), loadKkConfirmGomMaTab()]);
}

// onKkConfirmSessionInputChanged/onKkConfirmGomMaSessionInputChanged (MỚI, 12/2026) — dò ngược label gõ/
// chọn trong kkConfirmActiveThongKe/kkConfirmActiveGomMa để lấy lại đúng session.id (xem chú thích khai
// báo 2 mảng này ở trên). Gõ dở/không khớp kỳ nào thì BỎ QUA, giữ nguyên lựa chọn đang có.
function onKkConfirmSessionInputChanged() {
  const raw = (document.getElementById('kkConfirmSessionInput')?.value || '').trim();
  if (!raw) { kkConfirmSessionId = null; loadKkConfirmTab(); return; }
  const matched = kkConfirmActiveThongKe.find(s => s.tenKy === raw);
  if (!matched) return;
  kkConfirmSessionId = matched.id;
  loadKkConfirmTab();
}
function onKkConfirmGomMaSessionInputChanged() {
  const raw = (document.getElementById('kkConfirmGomMaSessionInput')?.value || '').trim();
  if (!raw) { kkConfirmGomMaSessionId = null; loadKkConfirmGomMaTab(); return; }
  const matched = kkConfirmActiveGomMa.find(s => s.tenKy === raw);
  if (!matched) return;
  kkConfirmGomMaSessionId = matched.id;
  loadKkConfirmGomMaTab();
}

async function loadKkConfirmTab() {
  const sessionId = kkConfirmSessionId || 0;
  const bodyWrap = document.getElementById('kkConfirmBody');
  kkConfirmSessionId = sessionId || null;
  if (!sessionId) { if (bodyWrap) bodyWrap.classList.add('hidden'); return; }
  if (bodyWrap) bodyWrap.classList.remove('hidden');
  try {
    const [countsRes, confirmRes, soatConfirmRes] = await Promise.all([
      fetch(`/api/stocktake/counts?sessionId=${sessionId}`),
      fetch(`/api/stocktake/shelf-confirmations?sessionId=${sessionId}`),
      fetch(`/api/stocktake/shelf-kiem-soat-confirmations?sessionId=${sessionId}`)
    ]);
    if (countsRes.status === 401 || confirmRes.status === 401 || soatConfirmRes.status === 401) return handleSessionExpired();
    const countsBody = await countsRes.json().catch(() => ({}));
    const confirmBody = await confirmRes.json().catch(() => ({}));
    const soatConfirmBody = await soatConfirmRes.json().catch(() => ({}));
    kkConfirmCounts = countsRes.ok ? (countsBody.items || []) : [];
    kkConfirmConfirmations = confirmRes.ok ? (confirmBody.items || []) : [];
    kkConfirmSoatConfirmations = soatConfirmRes.ok ? (soatConfirmBody.items || []) : [];
    if (confirmRes.ok) cacheKkConfirmListOffline('KIEMDEM', sessionId, kkConfirmConfirmations);
    if (soatConfirmRes.ok) cacheKkConfirmListOffline('KIEMSOAT', sessionId, kkConfirmSoatConfirmations);
  } catch (err) {
    // Mất mạng thật (MỚI, 12/2026) — dùng bản cache Xác Nhận gần nhất của ĐÚNG kỳ này (đã quét ở đâu vẫn
    // hiện ĐÚNG số liệu đó, xem renderKkScanList()'s st.counts riêng — KHÔNG đụng tới ở đây) kèm danh sách
    // Xác Nhận đã lưu, để vẫn thao tác Xác Nhận/Gỡ Xác Nhận offline được (xem queueKkConfirmOffline()).
    if (!(err instanceof TypeError)) { kkConfirmCounts = []; kkConfirmConfirmations = []; kkConfirmSoatConfirmations = []; }
    else {
      kkConfirmConfirmations = getKkConfirmListOffline('KIEMDEM', sessionId)?.items || [];
      kkConfirmSoatConfirmations = getKkConfirmListOffline('KIEMSOAT', sessionId)?.items || [];
      // kkConfirmCounts (danh sách quầy kệ ĐÃ quét trong kỳ) không có cache riêng — GIỮ NGUYÊN giá trị cũ
      // đang có trong phiên trình duyệt này (nếu đã tải lúc còn mạng) thay vì xoá trắng, để vẫn thấy được
      // quầy kệ nào cần Xác Nhận.
    }
  }
  renderKkConfirmShelfList();
  renderKkConfirmSoatShelfList();
}

// kkConfirmBulkBarHtml() — khung "Chọn tất cả" + 2 nút "Xác Nhận Đã Chọn"/"Gỡ Xác Nhận Đã Chọn" (MỚI,
// 12/2026) — render GIỐNG NHAU cho cả 3 danh sách Kiểm Đếm/Kiểm Soát/Gom Mã, chỉ khác `kind`/id khung.
function kkConfirmBulkBarHtml(kind, barId) {
  return `<div id="${barId}" class="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs bg-gray-50 border rounded px-2 py-1.5">
    <label class="flex items-center gap-1.5 shrink-0">
      <input type="checkbox" data-op-change="toggleKkConfirmSelectAll" data-arg0="${kind}" data-arg-el="1">
      <span>Chọn tất cả</span>
    </label>
    <span data-role="count" class="text-gray-500 truncate flex-1 min-w-0"></span>
    <div class="flex gap-1.5 shrink-0">
      <button type="button" data-bulk-btn disabled data-op="bulkConfirmKkShelves" data-arg0="${kind}" class="opacity-40 cursor-not-allowed px-2 py-1 rounded bg-cyan-700 text-white font-bold">✅ Xác Nhận Đã Chọn</button>
      <button type="button" data-bulk-btn disabled data-op="bulkUnconfirmKkShelves" data-arg0="${kind}" class="opacity-40 cursor-not-allowed px-2 py-1 rounded bg-red-600 text-white font-bold">↩️ Gỡ Xác Nhận Đã Chọn</button>
    </div>
  </div>`;
}

function renderKkConfirmShelfList() {
  const listBody = document.getElementById('kkConfirmShelfListBody');
  if (!listBody) return;
  // CHỈ hiện quầy kệ CÓ hoạt động Kiểm Đếm thật (slKiemDem > 0) trong đúng kỳ này — đúng khuôn
  // listUnconfirmedCountedShelfIds() phía server (lib/stocktakeEngine.js).
  const rawShelfIds = [...new Set(kkConfirmCounts.filter(c => Number(c.slKiemDem) > 0).map(c => c.shelfLocationId))];
  kkConfirmPopulateFilterSuggestions('KIEMDEM', rawShelfIds);
  const shelfIds = kkConfirmFilterShelfIds('KIEMDEM', rawShelfIds, kkConfirmConfirmations);
  const bulkBar = kkConfirmBulkBarHtml('KIEMDEM', 'kkConfirmBulkBarKiemDem');
  if (!rawShelfIds.length) {
    listBody.innerHTML = '<p class="text-gray-400 text-sm">Chưa có quầy kệ nào được Kiểm Đếm trong kỳ này.</p>';
  } else if (!shelfIds.length) {
    listBody.innerHTML = '<p class="text-gray-400 text-sm">Không tìm thấy quầy kệ khớp bộ lọc.</p>';
  } else {
    const allLocations = DB.kiemKeShelfLocations || [];
    listBody.innerHTML = bulkBar + shelfIds.map(sid => {
      const loc = allLocations.find(l => l.id === sid);
      const label = loc ? `${loc.code} — ${loc.name}` : `#${sid}`;
      const cb = `<input type="checkbox" data-shelf-id="${sid}" data-op-change="toggleKkConfirmSelect" data-arg0="KIEMDEM" data-arg1="${sid}" class="shrink-0"${kkConfirmSelected.KIEMDEM.has(sid) ? ' checked' : ''}>`;
      const confirmedRow = kkConfirmConfirmations.find(c => c.shelfLocationId === sid);
      // Xác Nhận/Gỡ Xác Nhận offline (MỚI, 12/2026) — xem docs/kiem-ke-kiem-soat-offline.md + renderKkScanList()
      // badge ⏳ tương tự: 1 hành động đang CHỜ đồng bộ (chưa chắc server đã áp dụng) hiện riêng, khác hẳn
      // trạng thái ✅/thường — người dùng tự Huỷ nếu bấm nhầm, không cần chờ có mạng mới sửa được.
      const pending = getKkPendingConfirm('KIEMDEM', sid);
      if (pending) {
        const msg = kkPendingConfirmText('KIEMDEM', pending);
        return `<div class="flex items-center justify-between border-b py-1.5 text-sm gap-2 bg-amber-50">
          <label class="flex items-center gap-2 min-w-0">${cb}<span class="min-w-0 break-words">⏳ ${escapeHtml(label)} <span class="text-amber-600 text-[11px]">— ${msg}</span></span></label>
          <button type="button" data-op="cancelKkPendingConfirm" data-arg0="KIEMDEM" data-arg1="${sid}" class="text-gray-600 text-xs font-bold hover:underline shrink-0">Huỷ</button>
        </div>`;
      }
      if (confirmedRow) {
        return `<div class="flex items-center justify-between border-b py-1.5 text-sm gap-2">
          <label class="flex items-center gap-2 min-w-0">${cb}<span class="truncate">✅ ${escapeHtml(label)} <span class="text-gray-400 text-[11px]">— đã xác nhận bởi ${escapeHtml(confirmedRow.confirmedByName || '')}</span></span></label>
          <button type="button" data-op="unconfirmKkShelf" data-arg0="${confirmedRow.id}" class="text-red-600 text-xs font-bold hover:underline shrink-0">Gỡ Xác Nhận</button>
        </div>`;
      }
      return `<div class="flex items-center justify-between border-b py-1.5 text-sm gap-2">
        <label class="flex items-center gap-2 min-w-0">${cb}<span class="truncate">${escapeHtml(label)}</span></label>
        <button type="button" data-op="confirmKkShelf" data-arg0="${sid}" class="shrink-0 px-2 py-1 rounded bg-cyan-700 text-white text-xs font-bold hover:bg-cyan-800">Xác Nhận</button>
      </div>`;
    }).join('');
  }
  updateKkConfirmBulkBarState('KIEMDEM');
  updateKkConfirmAllVisibility();
}

// cancelKkPendingConfirm() — nút "Huỷ" trên dòng ⏳ đang chờ đồng bộ (3 danh sách Kiểm Đếm/Kiểm Soát/Gom
// Mã dùng CHUNG hàm này, xem renderKkConfirm...ShelfList()) — chỉ xoá khỏi hàng đợi cục bộ, KHÔNG gọi
// server (hành động đó chưa từng gửi lên nếu đang pending).
async function cancelKkPendingConfirm(kind, shelfLocationIdStr) {
  await removeKkPendingConfirm(kkPendingConfirmKey(kind, Number(shelfLocationIdStr)));
  if (kind === 'KIEMDEM') renderKkConfirmShelfList();
  else if (kind === 'KIEMSOAT') renderKkConfirmSoatShelfList();
  else if (kind === 'GOMMA') renderKkConfirmGomMaShelfList();
}

// Máy chủ khoá quét ngay khi quầy được Xác Nhận, nên Xác Nhận phải tới SAU mọi lượt quét của quầy đó. Lượt quét còn chờ
// gửi (kể cả bị từ chối, người dùng chưa xử lý) thì Xác Nhận đứng đợi trong hàng đợi, nếu không số kiểm đếm sẽ thiếu.
let kkScansSendingNow = []; // lượt quét đang gửi trực tuyến, chưa có phản hồi (sóng yếu có thể treo lâu)
function kkScanSendingDone(clientScanId) {
  const sent = kkScansSendingNow.find(p => p.clientScanId === clientScanId);
  if (!sent) return;
  kkScansSendingNow = kkScansSendingNow.filter(p => p.clientScanId !== clientScanId);
  const waiting = kkOfflinePendingConfirms.some(c => c.action === 'confirm' && !c.lastError && Number(c.shelfLocationId) === Number(sent.shelfLocationId));
  if (currentUser && waiting) trySyncPendingKkConfirms(); // Xác Nhận quầy này đang đợi đúng lượt vừa gửi
}
function kkUnsentScans() {
  return [...kkOfflinePendingScans, ...kkScansSendingNow.filter(s => !kkOfflinePendingScans.some(p => p.clientScanId === s.clientScanId))];
}
function kkUnsentScansOf(kind, shelfLocationId, sessionId) {
  const mode = KK_SCAN_TAB_CONFIG[kind].apiMode;
  return kkUnsentScans().filter(p => p.mode === mode && Number(p.shelfLocationId) === Number(shelfLocationId) && Number(p.sessionId) === Number(sessionId));
}
// Trả về true nếu đã xếp Xác Nhận vào hàng đợi vì quầy còn lượt quét chưa gửi được; false thì gửi trực tiếp như thường.
// Mọi lượt còn lại đều bị từ chối thì hỏi người dùng, không giữ Xác Nhận mãi (máy chủ vẫn kiểm tra quyền/khoá quầy như
// thường). inBulk: nơi gọi đã gửi hàng đợi một lần cho cả loạt, không gửi lại và không hỏi từng quầy.
async function queueKkConfirmBehindScans(kind, shelfLocationId, sessionId, inBulk) {
  if (!kkUnsentScansOf(kind, shelfLocationId, sessionId).length) return false;
  if (!inBulk) await trySyncPendingKkScans();
  const left = kkUnsentScansOf(kind, shelfLocationId, sessionId);
  if (!left.length) return false;
  if (!inBulk && left.every(p => p.lastError) && confirm(`Quầy này có ${left.length} lượt quét bị máy chủ từ chối, CHƯA được tính vào số kiểm:\n${kkRejectedScanLines(left)}\n\nBấm OK để vẫn Xác Nhận mà không tính các lượt này (chúng vẫn nằm trong máy, không cần nữa thì xoá ở tab quét). Bấm Huỷ để giữ Xác Nhận ở trạng thái chờ và xử lý các lượt đó trước.`)) return false;
  const loc = (DB.kiemKeShelfLocations || []).find(l => l.id === shelfLocationId);
  await queueKkConfirmOffline(kind, shelfLocationId, sessionId, 'confirm', null, loc ? `${loc.code} — ${loc.name}` : '', false);
  return true;
}
function kkRejectedScanLines(list) {
  const lines = list.slice(0, 8).map(p => `• ${p.shelfLocationLabel ? p.shelfLocationLabel + ': ' : ''}mã ${p.maHang}, SL ${p.qty} (${p.lastError})`);
  return lines.concat(list.length > 8 ? [`… và ${list.length - 8} lượt khác`] : []).join('\n');
}
function kkPendingConfirmText(kind, pending) {
  const why = pending.lastError ? `, máy chủ từ chối: ${escapeHtml(pending.lastError)}` : '';
  if (pending.action !== 'confirm') return 'đang chờ GỠ xác nhận (CHƯA đồng bộ)' + why;
  const scans = kkUnsentScansOf(kind, pending.shelfLocationId, pending.sessionId);
  const rejected = scans.filter(p => p.lastError).length;
  return 'đã xác nhận (CHƯA đồng bộ)' + (scans.length ? `, chờ ${scans.length} lượt quét của quầy này gửi xong` : '') + (rejected ? ` (${rejected} lượt bị từ chối: xử lý ở tab quét, hoặc Huỷ rồi bấm Xác Nhận lại)` : '') + (scans.length ? '' : why);
}
async function confirmKkShelf(shelfLocationId) {
  if (!kkConfirmSessionId) return;
  if (await queueKkConfirmBehindScans('KIEMDEM', shelfLocationId, kkConfirmSessionId)) return renderKkConfirmShelfList();
  try {
    const res = await fetch('/api/stocktake/shelf-confirmations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: kkConfirmSessionId, shelfLocationId })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không xác nhận được, vui lòng thử lại.'); return; }
  } catch (err) {
    if (!(err instanceof TypeError)) { alert('⛔ Không thể kết nối tới máy chủ.'); return; }
    // Mất mạng thật — queue vào kkPendingConfirms (xem docs/kiem-ke-kiem-soat-offline.md) thay vì báo lỗi.
    const loc = (DB.kiemKeShelfLocations || []).find(l => l.id === shelfLocationId);
    await queueKkConfirmOffline('KIEMDEM', shelfLocationId, kkConfirmSessionId, 'confirm', null, loc ? `${loc.code} — ${loc.name}` : '', false);
    renderKkConfirmShelfList();
    return;
  }
  await loadKkConfirmTab();
}

async function unconfirmKkShelf(id) {
  if (!confirm('Gỡ Xác Nhận quầy kệ này? Quầy kệ sẽ mở lại cho Kiểm Đếm.')) return;
  const row = kkConfirmConfirmations.find(c => c.id === id);
  try {
    const res = await fetch(`/api/stocktake/shelf-confirmations/${id}`, { method: 'DELETE' });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không gỡ được, vui lòng thử lại.'); return; }
  } catch (err) {
    if (!(err instanceof TypeError)) { alert('⛔ Không thể kết nối tới máy chủ.'); return; }
    // Mất mạng thật — CẦN id thật đã có (xem queueKkConfirmOffline(), tham số confirmationId) vì Gỡ Xác
    // Nhận offline chỉ áp dụng cho dòng ĐÃ đồng bộ (có id thật từ server) — dòng vừa Xác Nhận offline
    // (chưa đồng bộ) dùng nút "Huỷ" (cancelKkPendingConfirm()) chứ không qua đây.
    if (row) await queueKkConfirmOffline('KIEMDEM', row.shelfLocationId, kkConfirmSessionId, 'unconfirm', id, row.shelfLocationLabel || '', true);
    renderKkConfirmShelfList();
    return;
  }
  await loadKkConfirmTab();
}

// renderKkConfirmSoatShelfList()/confirmKkSoatShelf()/unconfirmKkSoatShelf() (12/2026) — mirror NGUYÊN 3
// hàm Kiểm Đếm ngay trên, chỉ khác: CHỈ hiện quầy kệ CÓ hoạt động Kiểm Soát thật (slKiemSoat > 0, không
// phải slKiemDem), gọi route riêng "shelf-kiem-soat-confirmations". Quầy kệ chưa từng ai Kiểm Soát thì
// KHÔNG hiện ở danh sách này (không bắt buộc xác nhận) — xem listUnconfirmedSoatedShelfIds().
function renderKkConfirmSoatShelfList() {
  const listBody = document.getElementById('kkConfirmSoatShelfListBody');
  if (!listBody) return;
  const rawShelfIds = [...new Set(kkConfirmCounts.filter(c => Number(c.slKiemSoat) > 0).map(c => c.shelfLocationId))];
  kkConfirmPopulateFilterSuggestions('KIEMSOAT', rawShelfIds);
  const shelfIds = kkConfirmFilterShelfIds('KIEMSOAT', rawShelfIds, kkConfirmSoatConfirmations);
  const bulkBar = kkConfirmBulkBarHtml('KIEMSOAT', 'kkConfirmBulkBarKiemSoat');
  if (!rawShelfIds.length) {
    listBody.innerHTML = '<p class="text-gray-400 text-sm">Chưa có quầy kệ nào được Kiểm Soát trong kỳ này.</p>';
  } else if (!shelfIds.length) {
    listBody.innerHTML = '<p class="text-gray-400 text-sm">Không tìm thấy quầy kệ khớp bộ lọc.</p>';
  } else {
    const allLocations = DB.kiemKeShelfLocations || [];
    listBody.innerHTML = bulkBar + shelfIds.map(sid => {
      const loc = allLocations.find(l => l.id === sid);
      const label = loc ? `${loc.code} — ${loc.name}` : `#${sid}`;
      const cb = `<input type="checkbox" data-shelf-id="${sid}" data-op-change="toggleKkConfirmSelect" data-arg0="KIEMSOAT" data-arg1="${sid}" class="shrink-0"${kkConfirmSelected.KIEMSOAT.has(sid) ? ' checked' : ''}>`;
      const confirmedRow = kkConfirmSoatConfirmations.find(c => c.shelfLocationId === sid);
      const pending = getKkPendingConfirm('KIEMSOAT', sid);
      if (pending) {
        const msg = kkPendingConfirmText('KIEMSOAT', pending);
        return `<div class="flex items-center justify-between border-b py-1.5 text-sm gap-2 bg-amber-50">
          <label class="flex items-center gap-2 min-w-0">${cb}<span class="min-w-0 break-words">⏳ ${escapeHtml(label)} <span class="text-amber-600 text-[11px]">— ${msg}</span></span></label>
          <button type="button" data-op="cancelKkPendingConfirm" data-arg0="KIEMSOAT" data-arg1="${sid}" class="text-gray-600 text-xs font-bold hover:underline shrink-0">Huỷ</button>
        </div>`;
      }
      if (confirmedRow) {
        return `<div class="flex items-center justify-between border-b py-1.5 text-sm gap-2">
          <label class="flex items-center gap-2 min-w-0">${cb}<span class="truncate">✅ ${escapeHtml(label)} <span class="text-gray-400 text-[11px]">— đã xác nhận bởi ${escapeHtml(confirmedRow.confirmedByName || '')}</span></span></label>
          <button type="button" data-op="unconfirmKkSoatShelf" data-arg0="${confirmedRow.id}" class="text-red-600 text-xs font-bold hover:underline shrink-0">Gỡ Xác Nhận</button>
        </div>`;
      }
      return `<div class="flex items-center justify-between border-b py-1.5 text-sm gap-2">
        <label class="flex items-center gap-2 min-w-0">${cb}<span class="truncate">${escapeHtml(label)}</span></label>
        <button type="button" data-op="confirmKkSoatShelf" data-arg0="${sid}" class="shrink-0 px-2 py-1 rounded bg-cyan-700 text-white text-xs font-bold hover:bg-cyan-800">Xác Nhận</button>
      </div>`;
    }).join('');
  }
  updateKkConfirmBulkBarState('KIEMSOAT');
  updateKkConfirmAllVisibility();
}

async function confirmKkSoatShelf(shelfLocationId) {
  if (!kkConfirmSessionId) return;
  if (await queueKkConfirmBehindScans('KIEMSOAT', shelfLocationId, kkConfirmSessionId)) return renderKkConfirmSoatShelfList();
  try {
    const res = await fetch('/api/stocktake/shelf-kiem-soat-confirmations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: kkConfirmSessionId, shelfLocationId })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không xác nhận được, vui lòng thử lại.'); return; }
  } catch (err) {
    if (!(err instanceof TypeError)) { alert('⛔ Không thể kết nối tới máy chủ.'); return; }
    const loc = (DB.kiemKeShelfLocations || []).find(l => l.id === shelfLocationId);
    await queueKkConfirmOffline('KIEMSOAT', shelfLocationId, kkConfirmSessionId, 'confirm', null, loc ? `${loc.code} — ${loc.name}` : '', false);
    renderKkConfirmSoatShelfList();
    return;
  }
  await loadKkConfirmTab();
}

async function unconfirmKkSoatShelf(id) {
  if (!confirm('Gỡ Xác Nhận Kiểm Soát quầy kệ này? Quầy kệ sẽ mở lại cho Kiểm Soát.')) return;
  const row = kkConfirmSoatConfirmations.find(c => c.id === id);
  try {
    const res = await fetch(`/api/stocktake/shelf-kiem-soat-confirmations/${id}`, { method: 'DELETE' });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không gỡ được, vui lòng thử lại.'); return; }
  } catch (err) {
    if (!(err instanceof TypeError)) { alert('⛔ Không thể kết nối tới máy chủ.'); return; }
    if (row) await queueKkConfirmOffline('KIEMSOAT', row.shelfLocationId, kkConfirmSessionId, 'unconfirm', id, row.shelfLocationLabel || '', true);
    renderKkConfirmSoatShelfList();
    return;
  }
  await loadKkConfirmTab();
}

// loadKkConfirmGomMaTab()/renderKkConfirmGomMaShelfList()/confirmKkGomMaShelf()/unconfirmKkGomMaShelf()
// (MỚI, 12/2026) — mirror NGUYÊN khuôn Kiểm Soát ngay trên, chỉ khác: dùng Kỳ Gom Mã riêng
// (kkConfirmGomMaSessionId, selector #kkConfirmGomMaSessionSelect — Gom Mã thuộc loaiKy='GOM_MA', KHÁC
// Kỳ Kiểm Kê loaiKy='THONG_KE' của Kiểm Đếm/Kiểm Soát), lọc theo slGomMa > 0, gọi route riêng
// "shelf-gom-ma-confirmations". KHÔNG tham gia updateKkConfirmAllVisibility() — Gom Mã đóng Kỳ riêng ở
// Tab 1 (nút "Đóng Kỳ" thủ công), không liên quan điều kiện đóng Kỳ Kiểm Kê.
async function loadKkConfirmGomMaTab() {
  const sessionId = kkConfirmGomMaSessionId || 0;
  const bodyWrap = document.getElementById('kkConfirmGomMaBody');
  if (!sessionId) { if (bodyWrap) bodyWrap.classList.add('hidden'); return; }
  if (bodyWrap) bodyWrap.classList.remove('hidden');
  try {
    const [countsRes, confirmRes] = await Promise.all([
      fetch(`/api/stocktake/counts?sessionId=${sessionId}`),
      fetch(`/api/stocktake/shelf-gom-ma-confirmations?sessionId=${sessionId}`)
    ]);
    if (countsRes.status === 401 || confirmRes.status === 401) return handleSessionExpired();
    const countsBody = await countsRes.json().catch(() => ({}));
    const confirmBody = await confirmRes.json().catch(() => ({}));
    kkConfirmGomMaCounts = countsRes.ok ? (countsBody.items || []) : [];
    kkConfirmGomMaConfirmations = confirmRes.ok ? (confirmBody.items || []) : [];
    if (confirmRes.ok) cacheKkConfirmListOffline('GOMMA', sessionId, kkConfirmGomMaConfirmations);
  } catch (err) {
    // Cùng xử lý mất mạng như loadKkConfirmTab() ở trên.
    if (!(err instanceof TypeError)) { kkConfirmGomMaCounts = []; kkConfirmGomMaConfirmations = []; }
    else kkConfirmGomMaConfirmations = getKkConfirmListOffline('GOMMA', sessionId)?.items || [];
  }
  renderKkConfirmGomMaShelfList();
}

function renderKkConfirmGomMaShelfList() {
  const listBody = document.getElementById('kkConfirmGomMaShelfListBody');
  if (!listBody) return;
  const rawShelfIds = [...new Set(kkConfirmGomMaCounts.filter(c => Number(c.slGomMa) > 0).map(c => c.shelfLocationId))];
  kkConfirmPopulateFilterSuggestions('GOMMA', rawShelfIds);
  const shelfIds = kkConfirmFilterShelfIds('GOMMA', rawShelfIds, kkConfirmGomMaConfirmations);
  const bulkBar = kkConfirmBulkBarHtml('GOMMA', 'kkConfirmBulkBarGomMa');
  if (!rawShelfIds.length) {
    listBody.innerHTML = '<p class="text-gray-400 text-sm">Chưa có quầy kệ nào được Gom Mã trong kỳ này.</p>';
  } else if (!shelfIds.length) {
    listBody.innerHTML = '<p class="text-gray-400 text-sm">Không tìm thấy quầy kệ khớp bộ lọc.</p>';
  } else {
    const allLocations = DB.kiemKeShelfLocations || [];
    listBody.innerHTML = bulkBar + shelfIds.map(sid => {
      const loc = allLocations.find(l => l.id === sid);
      const label = loc ? `${loc.code} — ${loc.name}` : `#${sid}`;
      const cb = `<input type="checkbox" data-shelf-id="${sid}" data-op-change="toggleKkConfirmSelect" data-arg0="GOMMA" data-arg1="${sid}" class="shrink-0"${kkConfirmSelected.GOMMA.has(sid) ? ' checked' : ''}>`;
      const confirmedRow = kkConfirmGomMaConfirmations.find(c => c.shelfLocationId === sid);
      const pending = getKkPendingConfirm('GOMMA', sid);
      if (pending) {
        const msg = kkPendingConfirmText('GOMMA', pending);
        return `<div class="flex items-center justify-between border-b py-1.5 text-sm gap-2 bg-amber-50">
          <label class="flex items-center gap-2 min-w-0">${cb}<span class="min-w-0 break-words">⏳ ${escapeHtml(label)} <span class="text-amber-600 text-[11px]">— ${msg}</span></span></label>
          <button type="button" data-op="cancelKkPendingConfirm" data-arg0="GOMMA" data-arg1="${sid}" class="text-gray-600 text-xs font-bold hover:underline shrink-0">Huỷ</button>
        </div>`;
      }
      if (confirmedRow) {
        return `<div class="flex items-center justify-between border-b py-1.5 text-sm gap-2">
          <label class="flex items-center gap-2 min-w-0">${cb}<span class="truncate">✅ ${escapeHtml(label)} <span class="text-gray-400 text-[11px]">— đã xác nhận bởi ${escapeHtml(confirmedRow.confirmedByName || '')}</span></span></label>
          <button type="button" data-op="unconfirmKkGomMaShelf" data-arg0="${confirmedRow.id}" class="text-red-600 text-xs font-bold hover:underline shrink-0">Gỡ Xác Nhận</button>
        </div>`;
      }
      return `<div class="flex items-center justify-between border-b py-1.5 text-sm gap-2">
        <label class="flex items-center gap-2 min-w-0">${cb}<span class="truncate">${escapeHtml(label)}</span></label>
        <button type="button" data-op="confirmKkGomMaShelf" data-arg0="${sid}" class="shrink-0 px-2 py-1 rounded bg-cyan-700 text-white text-xs font-bold hover:bg-cyan-800">Xác Nhận</button>
      </div>`;
    }).join('');
  }
  updateKkConfirmBulkBarState('GOMMA');
}

async function confirmKkGomMaShelf(shelfLocationId) {
  if (!kkConfirmGomMaSessionId) return;
  if (await queueKkConfirmBehindScans('GOMMA', shelfLocationId, kkConfirmGomMaSessionId)) return renderKkConfirmGomMaShelfList();
  try {
    const res = await fetch('/api/stocktake/shelf-gom-ma-confirmations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: kkConfirmGomMaSessionId, shelfLocationId })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không xác nhận được, vui lòng thử lại.'); return; }
  } catch (err) {
    if (!(err instanceof TypeError)) { alert('⛔ Không thể kết nối tới máy chủ.'); return; }
    const loc = (DB.kiemKeShelfLocations || []).find(l => l.id === shelfLocationId);
    await queueKkConfirmOffline('GOMMA', shelfLocationId, kkConfirmGomMaSessionId, 'confirm', null, loc ? `${loc.code} — ${loc.name}` : '', false);
    renderKkConfirmGomMaShelfList();
    return;
  }
  await loadKkConfirmGomMaTab();
}

async function unconfirmKkGomMaShelf(id) {
  if (!confirm('Gỡ Xác Nhận Gom Mã quầy kệ này? Quầy kệ sẽ mở lại cho Gom Mã.')) return;
  const row = kkConfirmGomMaConfirmations.find(c => c.id === id);
  try {
    const res = await fetch(`/api/stocktake/shelf-gom-ma-confirmations/${id}`, { method: 'DELETE' });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không gỡ được, vui lòng thử lại.'); return; }
  } catch (err) {
    if (!(err instanceof TypeError)) { alert('⛔ Không thể kết nối tới máy chủ.'); return; }
    if (row) await queueKkConfirmOffline('GOMMA', row.shelfLocationId, kkConfirmGomMaSessionId, 'unconfirm', id, row.shelfLocationLabel || '', true);
    renderKkConfirmGomMaShelfList();
    return;
  }
  await loadKkConfirmGomMaTab();
}

// toggleKkConfirmSelect()/toggleKkConfirmSelectAll()/updateKkConfirmBulkBarState()/bulkConfirmKkShelves()/
// bulkUnconfirmKkShelves() (MỚI, 12/2026) — cơ chế chọn nhiều DÙNG CHUNG cho cả 3 danh sách (kind =
// 'KIEMDEM'|'KIEMSOAT'|'GOMMA', xem KK_CONFIRM_KIND ở trên). Theo đúng khuôn
// toggleOperationEstimateImportRow() đã có (module-vanhanh... các module khác) — toggle thẳng vào Set,
// không cần đọc lại `.checked` của checkbox (trình duyệt đã tự phản ánh trên DOM).
function toggleKkConfirmSelect(kind, shelfLocationIdStr) {
  const set = kkConfirmSelected[kind];
  if (!set) return;
  const sid = Number(shelfLocationIdStr);
  if (set.has(sid)) set.delete(sid); else set.add(sid);
  updateKkConfirmBulkBarState(kind);
}

// toggleKkConfirmSelectAll(kind, el) — el = chính checkbox "Chọn tất cả" (truyền qua data-arg-el, CẦN
// đọc .checked thật vì phải đồng bộ lại checkbox từng dòng đang hiện, không chỉ Set nội bộ).
function toggleKkConfirmSelectAll(kind, el) {
  const cfg = KK_CONFIRM_KIND[kind];
  const set = kkConfirmSelected[kind];
  if (!cfg || !set) return;
  const listBody = document.getElementById(cfg.listBodyId);
  const checked = !!(el && el.checked);
  if (listBody) {
    listBody.querySelectorAll('input[type="checkbox"][data-shelf-id]').forEach((cbEl) => {
      cbEl.checked = checked;
      const sid = Number(cbEl.dataset.shelfId);
      if (checked) set.add(sid); else set.delete(sid);
    });
  }
  updateKkConfirmBulkBarState(kind);
}

function updateKkConfirmBulkBarState(kind) {
  const cfg = KK_CONFIRM_KIND[kind];
  const set = kkConfirmSelected[kind];
  if (!cfg || !set) return;
  const bar = document.getElementById(cfg.bulkBarId);
  if (!bar) return;
  const n = set.size;
  const countEl = bar.querySelector('[data-role="count"]');
  if (countEl) countEl.textContent = n > 0 ? `Đã chọn ${n} quầy kệ` : '';
  bar.querySelectorAll('button[data-bulk-btn]').forEach((btn) => {
    btn.disabled = n === 0;
    btn.classList.toggle('opacity-40', n === 0);
    btn.classList.toggle('cursor-not-allowed', n === 0);
  });
}

async function bulkConfirmKkShelves(kind) {
  const cfg = KK_CONFIRM_KIND[kind];
  if (!cfg) return;
  const sessionId = cfg.getSessionId();
  if (!sessionId) return;
  const ids = Array.from(kkConfirmSelected[kind]);
  if (!ids.length) return;
  const already = new Set(cfg.getConfirmations().map(c => c.shelfLocationId));
  const todo = ids.filter(id => !already.has(id));
  if (!todo.length) { alert('Các quầy kệ đã chọn đều đã được Xác Nhận rồi.'); return; }
  if (!confirm(`Xác Nhận ${todo.length} quầy kệ đã chọn?`)) return;
  const errors = [];
  if (todo.some(id => kkUnsentScansOf(kind, id, sessionId).length)) await trySyncPendingKkScans();
  for (const shelfLocationId of todo) {
    if (await queueKkConfirmBehindScans(kind, shelfLocationId, sessionId, true)) continue; // còn lượt quét chưa gửi: tự gửi sau, danh sách hiện ⏳
    try {
      const res = await fetch(cfg.url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, shelfLocationId })
      });
      if (res.status === 401) return handleSessionExpired();
      const body = await res.json().catch(() => ({}));
      if (!res.ok) errors.push(`#${shelfLocationId}: ${body.error || 'lỗi không rõ'}`);
    } catch (err) {
      errors.push(`#${shelfLocationId}: không kết nối được máy chủ`);
    }
  }
  kkConfirmSelected[kind] = new Set();
  await cfg.reload();
  if (errors.length) alert(`⚠️ Một số quầy kệ không Xác Nhận được:\n${errors.join('\n')}`);
}

async function bulkUnconfirmKkShelves(kind) {
  const cfg = KK_CONFIRM_KIND[kind];
  if (!cfg) return;
  const ids = Array.from(kkConfirmSelected[kind]);
  if (!ids.length) return;
  const confirmations = cfg.getConfirmations();
  const rows = ids.map(sid => confirmations.find(c => c.shelfLocationId === sid)).filter(Boolean);
  if (!rows.length) { alert('Các quầy kệ đã chọn đều chưa được Xác Nhận.'); return; }
  if (!confirm(`Gỡ Xác Nhận ${rows.length} quầy kệ đã chọn?`)) return;
  const errors = [];
  for (const row of rows) {
    try {
      const res = await fetch(`${cfg.url}/${row.id}`, { method: 'DELETE' });
      if (res.status === 401) return handleSessionExpired();
      const body = await res.json().catch(() => ({}));
      if (!res.ok) errors.push(`#${row.shelfLocationId}: ${body.error || 'lỗi không rõ'}`);
    } catch (err) {
      errors.push(`#${row.shelfLocationId}: không kết nối được máy chủ`);
    }
  }
  kkConfirmSelected[kind] = new Set();
  await cfg.reload();
  if (errors.length) alert(`⚠️ Một số quầy kệ không Gỡ Xác Nhận được:\n${errors.join('\n')}`);
}

// updateKkConfirmAllVisibility() (12/2026, đổi tham số) — tự tính CẢ 2 điều kiện Kiểm Đếm/Kiểm Soát từ
// state hiện có thay vì nhận tham số đơn `allConfirmed` như trước, vì giờ nút "Xác Nhận Toàn Bộ Đợt" cần
// ĐỦ CẢ 2 mới bật (đúng route confirm-all phía server) — gọi được từ cả renderKkConfirmShelfList() lẫn
// renderKkConfirmSoatShelfList() mà không cần biết thứ tự gọi trước/sau.
function updateKkConfirmAllVisibility() {
  const wrap = document.getElementById('kkConfirmAllWrap');
  if (!wrap) return;
  // canConfirmStocktakeForDeptClient() CHỈ quyết định phạm vi SIÊU THỊ (fallback "đúng dept của mình" khi
  // KHÔNG có scope nào) — phải kết hợp canConfirmStocktakeClient() trước để chặn đúng người HOÀN TOÀN
  // không có kiemKeConfirmDo (nv1 kiểu "chỉ kiemKeKiemDemDo") khỏi bị lọt qua nhánh fallback đó (LỖI THẬT
  // suýt lọt khi mirror cho dept — xem test-stocktake-tab5-tab6-ui.js).
  const canSeeButton = canConfirmStocktakeClient(currentUser) && canConfirmStocktakeForDeptClient(currentUser, kkEffectiveDept());
  wrap.classList.toggle('hidden', !canSeeButton);
  if (!canSeeButton) return;
  const kiemDemShelfIds = [...new Set(kkConfirmCounts.filter(c => Number(c.slKiemDem) > 0).map(c => c.shelfLocationId))];
  const kiemSoatShelfIds = [...new Set(kkConfirmCounts.filter(c => Number(c.slKiemSoat) > 0).map(c => c.shelfLocationId))];
  const allKiemDemConfirmed = kiemDemShelfIds.every(sid => kkConfirmConfirmations.some(c => c.shelfLocationId === sid));
  const allKiemSoatConfirmed = kiemSoatShelfIds.every(sid => kkConfirmSoatConfirmations.some(c => c.shelfLocationId === sid));
  const allConfirmed = allKiemDemConfirmed && allKiemSoatConfirmed;
  const note = document.getElementById('kkConfirmAllNote');
  if (note) {
    const notes = [];
    if (!allKiemDemConfirmed) notes.push('còn quầy kệ đã Kiểm Đếm nhưng chưa Xác Nhận');
    if (!allKiemSoatConfirmed) notes.push('còn quầy kệ đã Kiểm Soát nhưng chưa Xác Nhận Kiểm Soát');
    note.textContent = notes.length ? `Chưa thể đóng kỳ — ${notes.join(', ')}.` : '';
  }
  const btn = wrap.querySelector('button[data-op="submitKkConfirmAll"]');
  if (btn) {
    btn.disabled = !allConfirmed;
    btn.className = `w-full px-3 py-2 rounded text-xs font-bold ${allConfirmed ? 'bg-cyan-700 text-white hover:bg-cyan-800' : 'bg-gray-300 text-gray-500 cursor-not-allowed'}`;
  }
}

async function submitKkConfirmAll() {
  const sessionId = kkConfirmSessionId; // giữ đúng kỳ lúc bấm, kể cả khi người dùng đổi kỳ trong lúc chờ gửi
  if (!sessionId) return;
  // Chốt kỳ rồi thì lượt quét còn trên máy không gửi lên được nữa.
  const unsent = () => kkUnsentScans().filter(p => Number(p.sessionId) === Number(sessionId));
  if (unsent().length) await trySyncPendingKkScans();
  if (kkConfirmSessionId !== sessionId) return;
  const left = unsent();
  const waiting = left.filter(p => !p.lastError).length;
  if (waiting) return alert(`⛔ Máy này còn ${waiting} lượt quét của kỳ này chưa gửi lên máy chủ. Chờ gửi xong rồi mới Xác Nhận Toàn Bộ Đợt.`);
  if (left.length && !confirm(`⚠️ Máy này còn ${left.length} lượt quét bị máy chủ từ chối, CHƯA được tính vào số kiểm:\n${kkRejectedScanLines(left)}\n\nChốt kỳ rồi thì không gửi lại được nữa. Vẫn tiếp tục chốt kỳ?`)) return;
  if (!confirm('Xác Nhận TOÀN BỘ đợt kiểm kê? Kỳ sẽ chuyển sang Đã chốt — khoá tuyệt đối, không ai thao tác thêm được (trừ Admin mở lại).')) return;
  try {
    const res = await fetch(`/api/stocktake/sessions/${sessionId}/confirm-all`, { method: 'POST' });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(body.error || 'Không xác nhận được, vui lòng thử lại.'); return; }
    alert('✅ Đã chốt kỳ kiểm kê thành công.' + (body.stockWarning ? `\n\n⚠️ ${body.stockWarning}.` : ''));
  } catch (err) {
    alert('⛔ Không thể kết nối tới máy chủ.'); return;
  }
  await enterKkConfirmTab();
}

// ===== Tab 7 "📊 Báo Cáo" (11/2026, tài liệu đề xuất mục A7) — LUÔN gắn với ĐÚNG 1 Kỳ đang chọn, KHÔNG
// gộp số liệu nhiều kỳ/nhiều loại kỳ (SỬA 11/2026 theo phản hồi người dùng: bản trước tự ý trộn thêm cột
// "Gom Mã (tham khảo)" từ 1 kỳ Gom Mã RIÊNG vào báo cáo kỳ Thống Kê — VI PHẠM đúng quy tắc "mỗi kỳ có
// Báo Cáo riêng, độc lập" của tài liệu đề xuất A3 điểm 65. Kỳ Thống Kê giờ CHỈ so sánh Tồn Kho Hệ Thống/
// Kiểm Đếm/Kiểm Soát của CHÍNH nó). Muốn so sánh 2 kỳ bất kỳ (VD Gom Mã vs Thống Kê, hay 2 kỳ Thống Kê
// khác đợt) dùng riêng bộ chọn "📊 So Sánh Với Kỳ Khác" (renderKkReportCompareChart()) — người dùng TỰ
// CHỌN, không tự động trộn ngầm. 5 màu CVD-safe CỐ ĐỊNH xuyên suốt (đã kiểm tra qua dataviz skill
// validate_palette.js): Tồn Kho Hệ Thống=xanh dương, Kiểm Đếm=cam, Kiểm Soát/Cuối Cùng=xanh ngọc, Kỳ A/
// Kỳ B (so sánh)=tím/hổ phách. Biểu đồ "So Sánh Siêu Thị" CHỈ Admin (server chỉ trả storeComparison cho
// Admin — xem routes/stocktake.js GET /report, Phase 1 chưa có "xem chéo nhiều siêu thị" cho không-Admin).
const KK_REPORT_COLOR_SYSTEM = '#2563eb', KK_REPORT_COLOR_KIEMDEM = '#ea580c', KK_REPORT_COLOR_FINAL = '#0d9488';
// KK_REPORT_COLOR_COMPARE_PALETTE (12/2026, MỞ RỘNG từ so sánh 1-vs-1 sang N-way theo yêu cầu người
// dùng "mở rộng so sánh NHIỀU kỳ cùng lúc") — 7 màu CỐ ĐỊNH (1 kỳ chính + tối đa 6 kỳ so sánh, xem giới
// hạn cứng ở server GET /report) theo ĐÚNG thứ tự cố định (KHÔNG xoay vòng/tự sinh thêm — quy ước
// dataviz: "gán màu phân loại theo thứ tự cố định, không cycle").
const KK_REPORT_COLOR_COMPARE_PALETTE = ['#7c3aed', '#b45309', '#db2777', '#0891b2', '#65a30d', '#475569', '#dc2626'];
let kkReportSessionId = null;
let kkReportCompareSessionIds = null; // MỚI, 12/2026 — mảng id (N-way), thay cho 1 id đơn trước đây
let kkReportSessionsCache = []; // Danh sách kỳ ĐANG HIỆN trong dropdown "Kỳ" (đã lọc theo siêu thị đang
// chọn ở kkReportDeptsSelected) — dò ngược label gõ/chọn ở #kkReportSessionInput (widget sdd* chỉ ghi
// label, không có "value" riêng).
let kkReportAllSessionsCache = []; // MỚI, 12/2026 — TOÀN BỘ kỳ của MỌI siêu thị người này được phép xem
// Báo Cáo (chưa lọc theo siêu thị đang chọn) — tải 1 LẦN khi vào tab, lọc lại ở client mỗi khi đổi chọn
// siêu thị (không cần gọi lại server).
let kkReportDeptsSelected = null; // MỚI, 12/2026 — mảng siêu thị đang chọn ở ô multi-select riêng của Tab 7.
let kkReportData = null; // cache nguyên response GET /report, dùng lại cho cả bảng/biểu đồ/Xuất Excel

// LỖI THẬT phát hiện 12/2026 (phản hồi TRỰC TIẾP người dùng, kèm ảnh chụp ô "Kỳ" hiện hàng chục dòng
// trùng nhãn: "nay nó hiện ra nhiều, có vẻ là rác?"): KHÔNG phải dữ liệu rác/trùng — đây là các kỳ THẬT,
// MỖI SIÊU THỊ 1 session riêng (do "chọn nhiều/tất cả siêu thị lúc Tạo Kỳ Mới" tạo), nhưng nhãn trước đây
// KHÔNG có tên siêu thị nên nhiều session (khác dept) cùng tenKy/trạng thái nhìn giống hệt nhau. Thêm
// s.dept vào nhãn để phân biệt được khi đang xem nhiều siêu thị cùng lúc ở Tab 7.
function kkReportSessionOptionLabel(s) {
  return `${s.loaiKy === 'GOM_MA' ? '📷 Gom Mã' : '🔢 Kiểm Kê'} — ${s.dept} — ${s.tenKy} (${TRANG_THAI_LABEL_VN[s.trangThai] || s.trangThai})`;
}
// enterKkReportTab() — LỖI THẬT đã vá (12/2026, phản hồi TRỰC TIẾP người dùng kèm ảnh chụp: "trong phần
// báo cáo này, nó lại lấy cái siêu thị chọn ở chỗ kỳ kiểm kê là không đúng luôn... cho phép tôi chọn tất
// cả siêu thị, hoặc chọn nhiều siêu thị"): TRƯỚC ĐÂY dùng CHUNG kkEffectiveDept() (= siêu thị đang chọn ở
// Tab 1/5), khiến admin phải tự qua Tab 1 đổi mới xem được đúng siêu thị cần, và KHÔNG xem được nhiều siêu
// thị cùng lúc. Nay gọi riêng GET /sessions?scope=report — route tự tính `allowedDepts` (TOÀN BỘ siêu thị
// người này được phép xem Báo Cáo, admin/kiemKeReportView = MỌI siêu thị, người khác = đúng siêu thị hồ sơ
// + allowlist Tab 8 — xem routes/stocktake.js) và trả `items` gồm sessions của TẤT CẢ các siêu thị đó —
// client tự dựng ô multi-select ĐỘC LẬP với Tab 1/5 (renderKkReportDeptPicker() ngay dưới).
async function enterKkReportTab() {
  kkReportSessionId = null;
  kkReportCompareSessionIds = null;
  kkReportData = null;
  const row = document.getElementById('kkReportDeptRow');
  if (row) row.innerHTML = '<label class="font-semibold">📍 Siêu thị:</label> <span class="text-gray-400">Đang tải...</span>';
  const inputEl = document.getElementById('kkReportSessionInput');
  try {
    const res = await fetch('/api/stocktake/sessions?scope=report');
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Không tải được danh sách kỳ');
    const sessions = Array.isArray(body.items) ? body.items.slice() : [];
    sessions.sort((a, b) => b.id - a.id);
    kkReportAllSessionsCache = sessions;
    renderKkReportDeptPicker(Array.isArray(body.allowedDepts) ? body.allowedDepts : []);
    return;
  } catch (err) {
    if (row) row.innerHTML = '<label class="font-semibold">📍 Siêu thị:</label> <span class="text-red-500">Lỗi tải danh sách siêu thị — thử lại.</span>';
    if (inputEl) inputEl.placeholder = '-- Lỗi tải danh sách kỳ --';
  }
  await loadKkReportTab();
}
// renderKkReportDeptPicker(allowedDepts) — MỚI, 12/2026: nhiều siêu thị (thường là admin/kiemKeReportView,
// resolveKiemKeInventoryDepts() trả MỌI siêu thị) -> ô multi-select riêng (CÙNG khuôn
// renderKkInventoryStoreOptions() ở Tab "📦 Tồn Kho"), mặc định chọn TẤT CẢ (giữ lại lựa chọn cũ nếu vẫn
// còn hợp lệ sau khi tải lại); đúng 1 siêu thị (IT/người được phân quyền 1 siêu thị) -> hiện tên cố định,
// KHÔNG có ô chọn (đúng yêu cầu "đứng đúng siêu thị đấy", không tự ý cho đổi sang siêu thị khác).
function renderKkReportDeptPicker(allowedDepts) {
  const row = document.getElementById('kkReportDeptRow');
  if (!row) return;
  if (allowedDepts.length > 1) {
    const prevSelected = (kkReportDeptsSelected || []).filter(d => allowedDepts.includes(d));
    const initialSelected = prevSelected.length ? prevSelected : allowedDepts;
    row.innerHTML = '<label class="font-semibold">📍 Siêu thị:</label> <div id="kkReportDeptMultiSelect" class="inline-block align-middle"></div>';
    kkReportDeptsSelected = initialSelected;
    renderMultiSelectDropdown('kkReportDeptMultiSelect', allowedDepts, initialSelected, {
      placeholder: '🔍 Tìm siêu thị (chọn được nhiều)...',
      emptyText: 'Chưa chọn siêu thị nào — chọn ít nhất 1 để xem báo cáo.',
      allToggle: true,
      onChange: () => { kkReportDeptsSelected = getMultiSelectValues('kkReportDeptMultiSelect'); renderKkReportSessionDropdown(); }
    });
  } else {
    kkReportDeptsSelected = allowedDepts.slice();
    row.innerHTML = `<label class="font-semibold">📍 Siêu thị:</label> <span>${escapeHtml(allowedDepts[0] || '(chưa được phân quyền siêu thị nào)')}</span>`;
  }
  renderKkReportSessionDropdown();
}
// renderKkReportSessionDropdown() — lọc kkReportAllSessionsCache theo ĐÚNG tập siêu thị đang chọn
// (kkReportDeptsSelected, hoàn toàn ở client, không gọi lại server), dựng lại dropdown "Kỳ" + ô "So Sánh
// Với Kỳ Khác" từ tập đã lọc, rồi tải lại báo cáo. Giữ nguyên kỳ đang chọn nếu vẫn còn trong tập mới.
function renderKkReportSessionDropdown() {
  const inputEl = document.getElementById('kkReportSessionInput');
  const depts = kkReportDeptsSelected || [];
  const sessions = kkReportAllSessionsCache.filter(s => depts.includes(s.dept));
  kkReportSessionsCache = sessions;
  if (inputEl) {
    sddSetOptions('kkReportSessionDropdown', sessions.map(s => ({ value: s.id, label: kkReportSessionOptionLabel(s) })));
    const stillValid = kkReportSessionId && sessions.some(s => s.id === kkReportSessionId);
    if (!stillValid) {
      const activeThongKe = sessions.find(s => s.loaiKy === 'THONG_KE' && s.trangThai === 'DANG_HOAT_DONG');
      if (activeThongKe) { kkReportSessionId = activeThongKe.id; inputEl.value = kkReportSessionOptionLabel(activeThongKe); }
      else { kkReportSessionId = null; inputEl.value = ''; }
    }
  }
  // "So Sánh Với Kỳ Khác" (tuỳ chọn, CHỌN NHIỀU — mở rộng N-way) — liệt kê MỌI kỳ của ĐÚNG tập siêu thị
  // đang chọn (kể cả khác loại), KHÔNG tự chọn mặc định (so sánh là hành động người dùng CHỦ ĐỘNG bật).
  renderMultiSelectDropdown('kkReportCompareMultiSelect', sessions.map(s => ({ value: s.id, label: kkReportSessionOptionLabel(s) })), [], {
    placeholder: '🔍 Tìm kỳ để thêm vào so sánh...',
    emptyText: 'Không so sánh (mặc định).',
    onChange: () => loadKkReportTab()
  });
  loadKkReportTab();
}
const TRANG_THAI_LABEL_VN = { NHAP: 'Nháp', DANG_HOAT_DONG: 'Đang hoạt động', DA_CHOT: 'Đã chốt' };

// onKkReportSessionInputChanged (MỚI, 12/2026, chuyển #kkReportSessionSelect sang sdd* theo yêu cầu
// người dùng) — dò ngược label gõ/chọn trong kkReportSessionsCache để lấy lại đúng session.id. Gõ dở/
// không khớp kỳ nào -> BỎ QUA, giữ nguyên lựa chọn đang có.
function onKkReportSessionInputChanged() {
  const raw = (document.getElementById('kkReportSessionInput')?.value || '').trim();
  if (!raw) { kkReportSessionId = null; loadKkReportTab(); return; }
  const matched = kkReportSessionsCache.find(s => kkReportSessionOptionLabel(s) === raw);
  if (!matched) return;
  kkReportSessionId = matched.id;
  loadKkReportTab();
}

// renderKkReportBody() — tách khỏi loadKkReportTab() (MỚI, 12/2026, xem chú thích đầy đủ ở
// kkOfflineReportCache) để dùng LẠI được cho CẢ nhánh hiện cache-first LẪN nhánh sau khi tải mới thành
// công — tránh viết lặp lại đúng 1 khối render* giống hệt nhau ở 2 nơi.
function renderKkReportBody() {
  const emptyNote = document.getElementById('kkReportEmptyNote');
  const bodyWrap = document.getElementById('kkReportBody');
  if (emptyNote) emptyNote.classList.add('hidden');
  if (bodyWrap) bodyWrap.classList.remove('hidden');
  resetListPage('kkReport');
  const filterInput = document.getElementById('kkReportFilter');
  if (filterInput) filterInput.value = '';
  renderKkReportStatCards();
  renderKkReportChart1();
  renderKkReportChart2();
  renderKkReportChart3();
  renderKkReportValueByStoreTable();
  renderKkReportCompareChart();
  renderKkReportTable('');
}
// loadKkReportTab() — LUÔN LẤY TỪ CSDL LÚC CẦN (MỚI, 12/2026, ĐỔI LẠI theo yêu cầu TRỰC TIẾP người dùng
// "cache không sử dụng vào mục đích nào thì báo cáo không cần cache... lúc nào lấy báo cáo thì mới lấy
// từ cơ sở dữ liệu xuống để đảm bảo không bị treo tab này" — SAU KHI xác nhận: cache trước đây chỉ phục
// vụ "hiện số cũ ngay cho đỡ chờ", KHÔNG hề được dùng làm nguồn tính so sánh (so sánh luôn tính mới từ
// CSDL thật mỗi lần gọi server, xem GET /api/stocktake/report) nên bỏ bước "hiện cache TRƯỚC khi gọi
// mạng" không mất gì về độ chính xác). KHÁC bản CACHE-FIRST cũ (đã gỡ): KHÔNG còn render dữ liệu cache cũ
// ngay khi vào tab/đổi kỳ nữa — luôn gọi thẳng server trước, CHỈ dùng cache làm dự phòng khi MẤT MẠNG
// THẬT (TypeError của fetch, xác nhận lại với người dùng — "vẫn hiện bản cũ NẾU mất mạng thật"), và
// KHÔNG dùng cache để che lỗi nghiệp vụ khác (403/404...) — lỗi nghiệp vụ luôn báo đúng lỗi thật, không
// âm thầm giữ nguyên số cũ trên màn hình.
async function loadKkReportTab() {
  const sessionId = kkReportSessionId || 0;
  // "So Sánh Với Kỳ Khác" giờ CHỌN NHIỀU (renderMultiSelectDropdown()) — đọc lại qua
  // getMultiSelectValues(), KHÔNG còn 1 <select> đơn.
  const compareSessionIds = getMultiSelectValues('kkReportCompareMultiSelect').map(Number).filter(Number.isFinite);
  const emptyNote = document.getElementById('kkReportEmptyNote');
  const bodyWrap = document.getElementById('kkReportBody');
  const offlineEl = document.getElementById('kkReportOfflineNote');
  if (offlineEl) offlineEl.classList.add('hidden');
  kkReportCompareSessionIds = compareSessionIds.length ? compareSessionIds : null;
  kkReportData = null;
  if (!sessionId) {
    if (bodyWrap) bodyWrap.classList.add('hidden');
    if (emptyNote) { emptyNote.classList.remove('hidden'); emptyNote.textContent = 'Chưa có kỳ nào để xem báo cáo — tạo kỳ ở tab "📅 Kỳ Kiểm Kê" trước.'; }
    return;
  }
  if (bodyWrap) bodyWrap.classList.add('hidden');
  if (emptyNote) { emptyNote.classList.remove('hidden'); emptyNote.textContent = 'Đang tải báo cáo...'; }
  try {
    const url = `/api/stocktake/report?sessionId=${sessionId}` + (compareSessionIds.length ? `&compareSessionId=${compareSessionIds.join(',')}` : '');
    const res = await fetch(url);
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      // Lỗi nghiệp vụ thật (403/404/400...) — LUÔN báo đúng lỗi, KHÔNG âm thầm rơi về số cũ trong cache
      // (kỳ/quyền có thể đã đổi thật, hiện nhầm số cũ sẽ gây hiểu sai).
      if (bodyWrap) bodyWrap.classList.add('hidden');
      if (emptyNote) { emptyNote.classList.remove('hidden'); emptyNote.textContent = '⛔ ' + (body.error || 'Không tải được báo cáo.'); }
      return;
    }
    kkReportData = body;
    await cacheKkReportOffline(sessionId, compareSessionIds, body);
  } catch (err) {
    // Mất mạng THẬT (TypeError của fetch, không phải lỗi nghiệp vụ ở nhánh !res.ok trên) — ĐÂY LÀ
    // TRƯỜNG HỢP DUY NHẤT được dùng bản cache gần nhất (nếu có), kèm cảnh báo rõ "dữ liệu cũ".
    const cachedFirst = getKkReportOfflineFallback(sessionId, compareSessionIds);
    if (!cachedFirst) {
      if (bodyWrap) bodyWrap.classList.add('hidden');
      if (emptyNote) { emptyNote.classList.remove('hidden'); emptyNote.textContent = '⛔ Không thể kết nối tới máy chủ.'; }
      return;
    }
    kkReportData = cachedFirst.data;
    if (offlineEl) {
      offlineEl.classList.remove('hidden');
      offlineEl.textContent = `🔌 Ngoại tuyến — báo cáo lúc ${cachedFirst.cachedAt ? new Date(cachedFirst.cachedAt).toLocaleString('vi-VN') : '(không rõ)'}, có thể chưa phải mới nhất.`;
    }
  }
  renderKkReportBody();
}

function kkReportIsGomMaKy() {
  return !!(kkReportData && kkReportData.session && kkReportData.session.loaiKy === 'GOM_MA');
}

function renderKkReportStatCards() {
  const wrap = document.getElementById('kkReportStatCards');
  if (!wrap || !kkReportData) return;
  // v33.42: nói rõ đang so với tồn kho lúc nào.
  const basisEl = document.getElementById('kkReportStockBasis');
  const basis = kkReportData.stockBasis;
  if (basisEl) {
    const when = v => { const d = new Date(v); return v && !isNaN(d) ? d.toLocaleString('vi-VN') : String(v || ''); };
    const closing = basis?.mode === 'CLOSING', live = basis?.mode === 'CLOSED_LIVE' && kkReportData.systemConfigured;
    basisEl.className = `text-xs rounded border px-3 py-2 ${closing ? 'bg-green-50 border-green-200 text-green-800' : 'bg-amber-50 border-amber-200 text-amber-800'}${closing || live ? '' : ' hidden'}`;
    basisEl.textContent = closing
      ? `🔒 So với tồn kho hệ thống lúc chốt kỳ ${when(basis.at)}${basis.stockAt ? ` (số liệu tồn kho cập nhật ${when(basis.stockAt)})` : ''}. Số này không đổi theo hàng bán các ngày sau.`
      : live ? '⚠️ Kỳ này không có số tồn kho lúc chốt, nên đang so với tồn kho hiện tại. Chênh lệch có thể gồm cả hàng đã bán hoặc nhập sau khi chốt.' : '';
  }
  const rows = kkReportData.rows || [];
  const totalFinal = rows.reduce((sum, r) => sum + (Number(r.finalQty) || 0), 0);
  const totalSystem = rows.reduce((sum, r) => sum + (r.systemQty === null ? 0 : Number(r.systemQty) || 0), 0);
  const diff = kkReportData.totalSystemSkuCount !== null ? (totalFinal - totalSystem) : null;
  const isGomMa = kkReportIsGomMaKy();
  const cards = [
    { label: 'Tổng Mã Tồn Kho Hệ Thống', value: kkReportData.totalSystemSkuCount === null ? '—' : kkReportData.totalSystemSkuCount, color: KK_REPORT_COLOR_SYSTEM },
    { label: isGomMa ? 'Mã Đã Gom' : 'Mã Đã Kiểm Đếm', value: kkReportData.countedSkuCount, color: KK_REPORT_COLOR_FINAL },
    { label: isGomMa ? 'Tổng SL Gom Mã' : 'Tổng SL Cuối Cùng', value: totalFinal.toLocaleString('vi-VN'), color: KK_REPORT_COLOR_FINAL },
    { label: 'Chênh Lệch So Hệ Thống', value: diff === null ? '—' : (diff > 0 ? '+' : '') + diff.toLocaleString('vi-VN'), color: diff === null ? '#6b7280' : (diff === 0 ? '#16a34a' : '#dc2626') }
  ];
  // "💰 Giá Trị Thừa/Thiếu" (12/2026, theo yêu cầu người dùng "lấy phần tồn kho với cả phần giá sang
  // để làm báo cáo xuất ra giá trị siêu thị thừa thiếu") — CHỈ Kỳ Kiểm Kê, CHỈ khi siêu thị có cấu hình
  // Mã Điểm (server trả valueReport=null nếu không áp dụng/không có Mã Điểm, KHÔNG hiện thẻ này thay vì
  // hiện "—" gây hiểu nhầm là lỗi). Mã chưa có giá được NÊU RÕ ngay trên thẻ, không âm thầm bỏ qua.
  if (kkReportData.valueReport) {
    const vr = kkReportData.valueReport;
    const sign = vr.tongGiaTri > 0 ? '+' : '';
    cards.push({
      label: '💰 Giá Trị Thừa/Thiếu' + (vr.soMaThieuGia ? ` (⚠️ ${vr.soMaThieuGia} mã chưa có giá)` : ''),
      value: sign + vr.tongGiaTri.toLocaleString('vi-VN') + ' đ',
      color: vr.tongGiaTri > 0 ? '#16a34a' : (vr.tongGiaTri < 0 ? '#dc2626' : '#6b7280')
    });
  }
  wrap.innerHTML = cards.map(c => `<div class="bg-white border rounded p-3 text-center">
    <div class="text-[11px] text-gray-500">${escapeHtml(c.label)}</div>
    <div class="text-lg font-bold" data-style="color:${c.color}">${escapeHtml(String(c.value))}</div>
  </div>`).join('');
}

// Biểu đồ cột nhóm nằm ngang dùng chung cho Chart 1 (theo mã hàng) + Chart 3 (theo siêu thị, Admin).
// items: [{label, values:[{value, color}]}] — value null bị BỎ QUA (không vẽ cột, không tính vào scale).
function kkReportTruncateLabel(label, maxLen) {
  return label.length > maxLen ? label.slice(0, maxLen - 1) + '…' : label;
}

// Xếp legend THEO ĐỘ RỘNG THẬT ước lượng (không dùng khoảng cách cố định 160px/mục) — tự XUỐNG DÒNG khi
// nhãn dài (VD tên Kỳ đầy đủ ở biểu đồ So Sánh Với Kỳ Khác) để không bị CHỒNG CHỮ lên nhau (lỗi thật phát
// hiện lúc build demo: 2 nhãn dài "🔢 Thống Kê — ..." + "📷 Gom Mã — ..." đè lên nhau ở khoảng cách cũ).
function kkReportLegendLayout(legendEntries, startX, availW) {
  const estCharW = 6.3, itemGap = 20, rowH = 18;
  let x = startX, row = 0;
  const html = legendEntries.map(e => {
    const itemW = 10 + 4 + e.label.length * estCharW + itemGap;
    if (x > startX && x + itemW > startX + availW) { x = startX; row += 1; }
    const y = 4 + row * rowH;
    const piece = `<rect x="${x}" y="${y}" width="10" height="10" fill="${e.color}" rx="2"></rect>
      <text x="${x + 14}" y="${y + 9}" fill="currentColor">${escapeHtml(e.label)}</text>`;
    x += itemW;
    return piece;
  }).join('');
  return { html, rows: row + 1 };
}

function kkReportHBarChartSvg(items, legendEntries) {
  if (!items.length) return '<p class="text-gray-400 text-sm">Không có dữ liệu để vẽ biểu đồ.</p>';
  const maxVal = Math.max(1, ...items.flatMap(it => it.values.map(v => v.value === null ? 0 : Number(v.value) || 0)));
  const rowH = 20, groupGap = 10, barGap = 2, leftW = 230, chartW = 380;
  const totalW = leftW + chartW + 50;
  const legend = kkReportLegendLayout(legendEntries, leftW, totalW - leftW);
  const topPad = 8 + legend.rows * 18 + 8;
  const barsPerGroup = items[0].values.length;
  const groupH = rowH * barsPerGroup + groupGap;
  const totalH = topPad + items.length * groupH;
  const scale = (v) => (Math.max(0, Number(v) || 0) / maxVal) * chartW;
  let svg = `<svg viewBox="0 0 ${totalW} ${totalH}" class="w-full" data-style="max-width:${totalW}px" role="img" aria-label="Biểu đồ cột so sánh">`;
  svg += `<g font-family="inherit" font-size="11">`;
  svg += legend.html;
  items.forEach((it, gi) => {
    const groupY = topPad + gi * groupH;
    svg += `<text x="${leftW - 8}" y="${groupY + (groupH - groupGap) / 2 + 4}" text-anchor="end" fill="currentColor">${escapeHtml(it.label)}</text>`;
    it.values.forEach((v, vi) => {
      if (v.value === null) return;
      const y = groupY + vi * rowH;
      const w = scale(v.value);
      svg += `<rect x="${leftW}" y="${y}" width="${Math.max(2, w)}" height="${rowH - barGap}" fill="${v.color}" rx="3"></rect>
        <text x="${leftW + w + 6}" y="${y + (rowH - barGap) / 2 + 4}" fill="currentColor" font-weight="600">${escapeHtml(String(v.value))}</text>`;
    });
  });
  svg += '</g></svg>';
  return svg;
}

// Chart 1 (A7 biểu đồ 1): Kỳ Thống Kê so sánh Tồn Kho Hệ Thống/Kiểm Đếm/Kiểm Soát của CHÍNH nó (KHÔNG
// Gom Mã — xem chú thích đầu khối Tab 7 phía trên); Kỳ Gom Mã so Tồn Kho Hệ Thống/Gom Mã của chính nó.
// Giới hạn TOP 12 mã lệch nhiều nhất so Tồn Kho Hệ Thống để biểu đồ không bị quá dài — bảng Chi Tiết bên
// dưới vẫn liệt kê ĐẦY ĐỦ mọi mã hàng.
function renderKkReportChart1() {
  const el = document.getElementById('kkReportChart1');
  const titleEl = document.getElementById('kkReportChart1Title');
  if (!el || !kkReportData) return;
  const isGomMa = kkReportIsGomMaKy();
  if (titleEl) titleEl.textContent = isGomMa ? 'Tồn Kho Hệ Thống vs Gom Mã (Top 12 lệch nhiều nhất)' : 'Tồn Kho Hệ Thống vs Kiểm Đếm vs Kiểm Soát (Top 12 lệch nhiều nhất)';
  const rows = (kkReportData.rows || []).slice();
  rows.sort((a, b) => {
    const da = a.systemQty === null ? a.finalQty : Math.abs(a.finalQty - a.systemQty);
    const db = b.systemQty === null ? b.finalQty : Math.abs(b.finalQty - b.systemQty);
    return db - da;
  });
  const top = rows.slice(0, 12);
  const legendEntries = [{ label: 'Tồn Kho Hệ Thống', color: KK_REPORT_COLOR_SYSTEM }];
  if (isGomMa) {
    legendEntries.push({ label: 'Gom Mã', color: KK_REPORT_COLOR_KIEMDEM });
  } else {
    legendEntries.push({ label: 'Kiểm Đếm', color: KK_REPORT_COLOR_KIEMDEM });
    legendEntries.push({ label: 'Kiểm Soát', color: KK_REPORT_COLOR_FINAL });
  }
  const items = top.map(r => ({
    label: kkReportTruncateLabel(`${r.maHang}${r.tenHang ? ' — ' + r.tenHang : ''}`, 34),
    values: isGomMa ? [
      { value: r.systemQty, color: KK_REPORT_COLOR_SYSTEM },
      { value: r.finalQty, color: KK_REPORT_COLOR_KIEMDEM }
    ] : [
      { value: r.systemQty, color: KK_REPORT_COLOR_SYSTEM },
      { value: r.kiemDemQty, color: KK_REPORT_COLOR_KIEMDEM },
      { value: r.kiemSoatQty, color: KK_REPORT_COLOR_FINAL }
    ]
  }));
  el.innerHTML = kkReportHBarChartSvg(items, legendEntries);
}

// Chart 2 (A7 biểu đồ 2): donut tiến độ — % mã hàng ĐÃ kiểm đếm/gom trên tổng mã Tồn Kho Hệ Thống.
function renderKkReportChart2() {
  const el = document.getElementById('kkReportChart2');
  const titleEl = document.getElementById('kkReportChart2Title');
  if (!el || !kkReportData) return;
  const isGomMa = kkReportIsGomMaKy();
  if (titleEl) titleEl.textContent = isGomMa ? 'Tiến Độ Gom Mã' : 'Tiến Độ Kiểm Đếm';
  const total = kkReportData.totalSystemSkuCount;
  const counted = kkReportData.countedSkuCount || 0;
  if (total === null || total === 0) {
    el.innerHTML = '<p class="text-gray-400 text-sm text-center">Chưa cấu hình/chưa có dữ liệu Tồn Kho Hệ Thống để tính tiến độ.</p>';
    return;
  }
  const pct = Math.min(100, Math.round((counted / total) * 100));
  const r = 54, circumference = 2 * Math.PI * r;
  const doneLen = circumference * (pct / 100);
  el.innerHTML = `<svg viewBox="0 0 140 140" width="160" height="160" role="img" aria-label="Biểu đồ tiến độ ${pct}%">
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="currentColor" stroke-opacity="0.12" stroke-width="16"></circle>
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="${KK_REPORT_COLOR_FINAL}" stroke-width="16"
      stroke-dasharray="${doneLen} ${circumference - doneLen}" stroke-linecap="round"
      transform="rotate(-90 70 70)"></circle>
    <text x="70" y="66" text-anchor="middle" font-size="22" font-weight="700" fill="currentColor">${pct}%</text>
    <text x="70" y="86" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.7">${counted}/${total} mã</text>
  </svg>`;
}

// Chart 3 (A7 biểu đồ 3): so sánh tổng SL giữa các siêu thị — CHỈ Admin (server chỉ trả storeComparison
// cho Admin), mỗi siêu thị dùng ĐÚNG kỳ Thống Kê gần nhất của chính nó (không nhất thiết là kỳ đang chọn
// ở trên — xem chú thích routes/stocktake.js GET /report).
function renderKkReportChart3() {
  const card = document.getElementById('kkReportChart3Card');
  const el = document.getElementById('kkReportChart3');
  if (!card || !el) return;
  const list = kkReportData && Array.isArray(kkReportData.storeComparison) ? kkReportData.storeComparison : null;
  if (!list) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  if (!list.length) { el.innerHTML = '<p class="text-gray-400 text-sm">Chưa có siêu thị nào có Kỳ Kiểm Kê.</p>'; return; }
  const items = list.map(s => ({
    label: s.dept,
    values: [
      { value: s.systemQty, color: KK_REPORT_COLOR_SYSTEM },
      { value: s.finalQty, color: KK_REPORT_COLOR_FINAL }
    ]
  }));
  el.innerHTML = kkReportHBarChartSvg(items, [
    { label: 'Tồn Kho Hệ Thống', color: KK_REPORT_COLOR_SYSTEM },
    { label: 'Kiểm Đếm/Cuối Cùng', color: KK_REPORT_COLOR_FINAL }
  ]);
}

// "💰 Giá Trị Thừa/Thiếu Theo Siêu Thị" (12/2026, CHỈ Admin) — bảng RIÊNG, KHÔNG vẽ chung biểu đồ cột
// với renderKkReportChart3() (SL và Tiền khác đơn vị, ghép chung 1 trục sẽ sai lệch thang đo — xem quy
// tắc "không trộn đơn vị trong 1 biểu đồ"). Xếp từ THIẾU nhiều nhất lên đầu (giá trị âm trước) để admin
// thấy ngay siêu thị cần chú ý mà không cần tự sắp xếp lại.
function renderKkReportValueByStoreTable() {
  const card = document.getElementById('kkReportValueByStoreCard');
  const body = document.getElementById('kkReportValueByStoreBody');
  if (!card || !body) return;
  const list = kkReportData && Array.isArray(kkReportData.storeComparison) ? kkReportData.storeComparison : null;
  const withValue = list ? list.filter(s => typeof s.tongGiaTri === 'number') : null;
  if (!withValue || !withValue.length) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const sorted = withValue.slice().sort((a, b) => a.tongGiaTri - b.tongGiaTri);
  body.innerHTML = `<table class="w-full text-sm">
    <thead><tr class="border-b text-left text-gray-500">
      <th class="py-1">Siêu Thị</th><th class="text-right">Giá Trị Thừa/Thiếu</th><th class="text-right">Mã Chưa Có Giá</th>
    </tr></thead>
    <tbody>${sorted.map(s => `<tr class="border-b last:border-0">
      <td class="py-1">${escapeHtml(s.dept)}</td>
      <td class="text-right font-semibold ${s.tongGiaTri > 0 ? 'text-green-600' : (s.tongGiaTri < 0 ? 'text-red-600' : '')}">${(s.tongGiaTri > 0 ? '+' : '') + s.tongGiaTri.toLocaleString('vi-VN')} đ</td>
      <td class="text-right ${s.soMaThieuGia ? 'text-amber-600' : 'text-gray-400'}">${s.soMaThieuGia || 0}</td>
    </tr>`).join('')}</tbody>
  </table>`;
}

// Hợp nhất kỳ ĐANG XEM CHÍNH với TẤT CẢ kỳ so sánh (kkReportData.compares, N-way — 12/2026, MỞ RỘNG từ
// so sánh 1-vs-1 theo yêu cầu người dùng "mở rộng so sánh NHIỀU kỳ cùng lúc") theo mã hàng — dùng chung
// cho biểu đồ So Sánh + sheet Excel "So Sánh Kỳ". Lấy `finalQty` của MỖI kỳ làm giá trị chính (Kiểm Đếm/
// Cuối Cùng cho kỳ Thống Kê, SL Gom Mã cho kỳ Gom Mã), hợp nhất ĐỦ mã hàng của MỌI kỳ liên quan (không
// chỉ đúng kỳ đang xem chính) để không bỏ sót mã chỉ có ở 1 kỳ so sánh. values[0] luôn là kỳ chính,
// values[i+1] là kkReportData.compares[i] — cùng thứ tự với KK_REPORT_COLOR_COMPARE_PALETTE.
function kkReportMergeAllCompareRows() {
  const compares = (kkReportData && kkReportData.compares) || [];
  if (!compares.length) return [];
  const maps = [new Map((kkReportData.rows || []).map(r => [r.maHang, r]))]
    .concat(compares.map(c => new Map((c.rows || []).map(r => [r.maHang, r]))));
  const maHangSet = new Set();
  maps.forEach(m => m.forEach((_, k) => maHangSet.add(k)));
  return [...maHangSet].map(maHang => {
    const entries = maps.map(m => m.get(maHang));
    const tenHangEntry = entries.find(e => e && e.tenHang);
    const maVachEntry = entries.find(e => e && e.maVach);
    return {
      maHang,
      tenHang: tenHangEntry ? tenHangEntry.tenHang : '',
      maVach: maVachEntry ? maVachEntry.maVach : '',
      values: entries.map(e => e ? e.finalQty : 0)
    };
  });
}

function kkReportSessionLabel(s) {
  return `${s.loaiKy === 'GOM_MA' ? '📷 Gom Mã' : '🔢 Kiểm Kê'} — ${s.dept} — ${s.tenKy}`;
}

// So Sánh Với Kỳ Khác (11/2026, theo đúng phản hồi người dùng: "nếu so sánh giữa các kỳ với nhau ấy, thì
// mới có phần gom mã... phải có thêm cái option để có thể lựa chọn so sánh"; MỞ RỘNG 12/2026 sang N-way)
// — CHỈ hiện khi người dùng TỰ CHỌN ít nhất 1 kỳ ở bộ chọn nhiều riêng, hoàn toàn tách biệt khỏi báo cáo
// chính (Chart 1/bảng Chi Tiết) để không lặp lại lỗi trộn ngầm Gom Mã vào kỳ Thống Kê.
function renderKkReportCompareChart() {
  const card = document.getElementById('kkReportCompareCard');
  const el = document.getElementById('kkReportCompareChart');
  const titleEl = document.getElementById('kkReportCompareTitle');
  if (!card || !el) return;
  const compares = kkReportData && kkReportData.compares;
  if (!compares || !compares.length) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const sessionLabels = [kkReportData.session.tenKy, ...compares.map(c => c.session.tenKy)];
  if (titleEl) titleEl.textContent = `So Sánh: ${sessionLabels.join(' vs ')}`;
  const combined = kkReportMergeAllCompareRows()
    .sort((x, y) => (Math.max(...y.values) - Math.min(...y.values)) - (Math.max(...x.values) - Math.min(...x.values)))
    .slice(0, 12);
  if (!combined.length) { el.innerHTML = '<p class="text-gray-400 text-sm">Không có mã hàng nào để so sánh.</p>'; return; }
  const items = combined.map(r => ({
    label: kkReportTruncateLabel(`${r.maHang}${r.tenHang ? ' — ' + r.tenHang : ''}`, 34),
    values: r.values.map((v, i) => ({ value: v, color: KK_REPORT_COLOR_COMPARE_PALETTE[i] }))
  }));
  const legendEntries = [kkReportData.session, ...compares.map(c => c.session)]
    .map((s, i) => ({ label: kkReportSessionLabel(s), color: KK_REPORT_COLOR_COMPARE_PALETTE[i] }));
  el.innerHTML = kkReportHBarChartSvg(items, legendEntries);
}

function kkReportFilteredRows(filterText) {
  const rows = (kkReportData && kkReportData.rows) || [];
  const q = stripVnDiacritics((filterText || '').trim().toLowerCase());
  if (!q) return rows;
  return rows.filter(r => stripVnDiacritics(`${r.maHang} ${r.maVach || ''} ${r.tenHang || ''}`.toLowerCase()).includes(q));
}

// kkReportHasValueCols() — chỉ hiện 2 cột "Giá"/"Giá Trị" khi server trả valueReport (CHỈ Kỳ Kiểm Kê +
// siêu thị có cấu hình Mã Điểm, xem GET /report). Ẩn hẳn 2 cột thay vì hiện toàn "—" cho đỡ rối bảng khi
// không áp dụng (Kỳ Gom Mã, hoặc siêu thị chưa cấu hình Mã Điểm).
function kkReportHasValueCols() { return !!(kkReportData && kkReportData.valueReport); }

function renderKkReportTable(filterText) {
  const thead = document.getElementById('kkReportTableHead');
  const tbody = document.getElementById('kkReportTableBody');
  if (!thead || !tbody || !kkReportData) return;
  const isGomMa = kkReportIsGomMaKy();
  const hasValue = kkReportHasValueCols();
  // Mã Vạch (MỚI, 11/2026, theo yêu cầu người dùng: "ở tất cả các tab của kiểm kê... bắt buộc phải có
  // hai cột đấy" — Mã Hàng nội bộ + Mã Vạch) — r.maVach do server gộp từ stocktakeCounts/tồn kho hệ
  // thống (xem sumCountsByMaHang()/computeSessionPrimaryRows(), routes/stocktake.js).
  thead.innerHTML = `<th class="py-1 pr-2">Mã Hàng</th><th class="pr-2">Mã Vạch</th><th>Tên Hàng</th>
    <th class="text-right">Tồn Kho Hệ Thống</th>
    ${isGomMa ? '<th class="text-right">SL Gom Mã</th>' : '<th class="text-right">Kiểm Đếm</th><th class="text-right">Kiểm Soát</th><th class="text-right">SL Cuối Cùng</th>'}
    <th class="text-right">Chênh Lệch</th>
    ${hasValue ? '<th class="text-right">Giá (Thường)</th><th class="text-right">Giá Trị</th>' : ''}`;
  const filtered = kkReportFilteredRows(filterText).slice().sort((a, b) => a.maHang.localeCompare(b.maHang, 'vi'));
  const colCount = (isGomMa ? 6 : 8) + (hasValue ? 2 : 0);
  const paginationEl = document.getElementById('paginationContainer_kkReport');
  if (paginationEl) paginationEl.innerHTML = buildPaginationBoxHTML('kkReport', 'renderKkReportTable');
  const items = paginateList('kkReport', filtered, 'renderKkReportTable', 'mã hàng');
  tbody.innerHTML = items.length ? items.map(r => {
    const diff = r.systemQty === null ? null : (r.finalQty - r.systemQty);
    return `<tr class="border-b last:border-0">
      <td class="py-1 pr-2 font-mono">${escapeHtml(r.maHang)}</td>
      <td class="pr-2 font-mono">${escapeHtml(r.maVach || '—')}</td>
      <td>${escapeHtml(r.tenHang || '')}</td>
      <td class="text-right">${r.systemQty === null ? '—' : escapeHtml(String(r.systemQty))}</td>
      ${isGomMa ? `<td class="text-right font-semibold">${escapeHtml(String(r.finalQty))}</td>` : `
      <td class="text-right">${escapeHtml(String(r.kiemDemQty))}</td>
      <td class="text-right">${r.kiemSoatQty === null ? '—' : escapeHtml(String(r.kiemSoatQty))}</td>
      <td class="text-right font-semibold">${escapeHtml(String(r.finalQty))}</td>`}
      <td class="text-right ${diff === null ? '' : (diff === 0 ? 'text-green-600' : 'text-red-600')}">${diff === null ? '—' : (diff > 0 ? '+' : '') + diff}</td>
      ${hasValue ? `
      <td class="text-right">${typeof r.giaThuong === 'number' ? r.giaThuong.toLocaleString('vi-VN') + ' đ' : '<span class="text-amber-600">chưa có giá</span>'}</td>
      <td class="text-right font-semibold ${r.giaTri === null ? '' : (r.giaTri > 0 ? 'text-green-600' : (r.giaTri < 0 ? 'text-red-600' : ''))}">${r.giaTri === null ? '—' : (r.giaTri > 0 ? '+' : '') + r.giaTri.toLocaleString('vi-VN') + ' đ'}</td>` : ''}
    </tr>`;
  }).join('') : `<tr><td colspan="${colCount}" class="p-3 text-center text-gray-400">Chưa có dữ liệu</td></tr>`;
}

// Xuất Excel — tái dùng ĐÚNG route dùng chung POST /api/admin/export-xlsx (CLAUDE.md: không tự viết
// route riêng). Sheet 1 LUÔN là chi tiết của ĐÚNG kỳ đang xem (không trộn Gom Mã nếu đang xem kỳ Thống
// Kê). Admin (có storeComparison) xuất thêm sheet "So Sánh Siêu Thị" (mỗi siêu thị 1 DÒNG tổng hợp, đúng
// yêu cầu tài liệu đề xuất A4 Tab 7). Có bật "So Sánh Với Kỳ Khác" thì xuất thêm sheet "So Sánh Kỳ".
function exportKkReportExcel() {
  if (!kkReportData) return;
  const isGomMa = kkReportIsGomMaKy();
  const hasValue = kkReportHasValueCols();
  const detailColumns = [
    { header: 'Mã Hàng', key: 'maHang' }, { header: 'Mã Vạch', key: 'maVach' }, { header: 'Tên Hàng', key: 'tenHang' },
    { header: 'Tồn Kho Hệ Thống', key: 'systemQty' },
    ...(isGomMa
      ? [{ header: 'SL Gom Mã', key: 'finalQty' }]
      : [{ header: 'Kiểm Đếm', key: 'kiemDemQty' }, { header: 'Kiểm Soát', key: 'kiemSoatQty' }, { header: 'SL Cuối Cùng', key: 'finalQty' }]),
    { header: 'Chênh Lệch', key: 'diff' },
    ...(hasValue ? [{ header: 'Giá (Thường)', key: 'giaThuong' }, { header: 'Giá Trị', key: 'giaTri' }] : [])
  ];
  const detailRows = (kkReportData.rows || []).map(r => ({
    maHang: r.maHang, maVach: r.maVach || '', tenHang: r.tenHang || '',
    systemQty: r.systemQty === null ? '' : r.systemQty,
    kiemDemQty: r.kiemDemQty === undefined ? '' : r.kiemDemQty,
    kiemSoatQty: (r.kiemSoatQty === null || r.kiemSoatQty === undefined) ? '' : r.kiemSoatQty,
    finalQty: r.finalQty,
    diff: r.systemQty === null ? '' : (r.finalQty - r.systemQty),
    giaThuong: typeof r.giaThuong === 'number' ? r.giaThuong : '',
    giaTri: typeof r.giaTri === 'number' ? r.giaTri : ''
  }));
  const sessionLabel = `${kkReportData.session.dept} - ${kkReportData.session.tenKy}`;
  const fileName = `BaoCaoKiemKe_${kkReportData.session.dept}_${kkReportData.session.tenKy}.xlsx`.replace(/[\\/:*?"<>|]/g, '_');
  const sheets = [{ sheetName: `Chi Tiết (${sessionLabel})`.slice(0, 31), columns: detailColumns, rows: detailRows }];
  if (Array.isArray(kkReportData.storeComparison) && kkReportData.storeComparison.length) {
    const hasStoreValue = kkReportData.storeComparison.some(s => typeof s.tongGiaTri === 'number');
    const cmpColumns = [
      { header: 'Siêu Thị', key: 'dept' }, { header: 'Kỳ Kiểm Kê', key: 'sessionName' },
      { header: 'Trạng Thái', key: 'trangThai' },
      { header: 'Tổng Tồn Kho Hệ Thống', key: 'systemQty' }, { header: 'Tổng Kiểm Đếm/Cuối Cùng', key: 'finalQty' },
      ...(hasStoreValue ? [{ header: 'Giá Trị Thừa/Thiếu', key: 'tongGiaTri' }, { header: 'Số Mã Chưa Có Giá', key: 'soMaThieuGia' }] : [])
    ];
    const cmpRows = kkReportData.storeComparison.map(s => ({
      dept: s.dept, sessionName: s.sessionName, trangThai: TRANG_THAI_LABEL_VN[s.trangThai] || s.trangThai,
      systemQty: s.systemQty === null ? '' : s.systemQty, finalQty: s.finalQty,
      tongGiaTri: typeof s.tongGiaTri === 'number' ? s.tongGiaTri : '',
      soMaThieuGia: typeof s.soMaThieuGia === 'number' ? s.soMaThieuGia : ''
    }));
    sheets.push({ sheetName: 'So Sánh Siêu Thị', columns: cmpColumns, rows: cmpRows });
  }
  // Sheet "So Sánh Kỳ" (12/2026, MỞ RỘNG N-way) — 1 cột SL riêng cho MỖI kỳ so sánh, không còn cố định
  // đúng 2 cột valueA/valueB như bản 1-vs-1 cũ.
  if (kkReportData.compares && kkReportData.compares.length) {
    const compareColumns = [
      { header: 'Mã Hàng', key: 'maHang' }, { header: 'Mã Vạch', key: 'maVach' }, { header: 'Tên Hàng', key: 'tenHang' },
      { header: kkReportData.session.tenKy, key: 'v0' },
      ...kkReportData.compares.map((c, i) => ({ header: c.session.tenKy, key: `v${i + 1}` }))
    ];
    const compareRowsOut = kkReportMergeAllCompareRows()
      .sort((a, b) => a.maHang.localeCompare(b.maHang, 'vi'))
      .map(r => {
        const out = { maHang: r.maHang, maVach: r.maVach, tenHang: r.tenHang };
        r.values.forEach((v, i) => { out[`v${i}`] = v; });
        return out;
      });
    sheets.push({ sheetName: 'So Sánh Kỳ', columns: compareColumns, rows: compareRowsOut });
  }
  if (sheets.length > 1) {
    downloadMultiSheetXlsxFromServer(fileName, sheets);
  } else {
    downloadXlsxFromServer(fileName, sheets[0].sheetName, sheets[0].columns, sheets[0].rows);
  }
}

// renderKkPeriodDeptRow() (12/2026, ĐỔI từ <select> sang sdd* theo yêu cầu người dùng "chuyển hết sang
// dạng drop down searchable" — trước đây CỐ Ý giữ nguyên <select> ở riêng ô này để tránh phá 2 bộ test
// Playwright dùng page.selectOption(), nay yêu cầu đã mở rộng phạm vi ra TOÀN BỘ Kiểm Kê nên đổi theo,
// cùng khuôn với renderKkShelfConfigDeptRow() ở Tab 5 ngay trên — value===label (tên siêu thị), không
// cần dò ngược field nào khác).
function renderKkPeriodDeptRow() {
  const row = document.getElementById('kkPeriodDeptRow');
  if (!row) return;
  const stores = kkSelectableDepts(currentUser);
  const isAdmin = !!currentUser.perms?.admin;
  // "🌐 Xem Tất Cả Siêu Thị" (MỚI, 12/2026, xem khai báo kkPeriodShowAllDepts ở trên) — CHỈ Admin thấy
  // checkbox này (khớp đúng gate scope=manage-all ở server), CHỈ hiện khi có từ 2 siêu thị trở lên (1
  // siêu thị thì "tất cả" với "đúng 1 siêu thị đang chọn" là như nhau, không cần thêm lựa chọn).
  const allToggle = (isAdmin && stores.length > 1)
    ? `<label class="flex items-center gap-1 text-xs font-semibold text-sky-700 cursor-pointer ml-2">
         <input type="checkbox" data-op-change="toggleKkPeriodShowAllDepts" data-arg-el="0" ${kkPeriodShowAllDepts ? 'checked' : ''}>
         🌐 Xem Tất Cả Siêu Thị
       </label>`
    : '';
  if (isAdmin && kkPeriodShowAllDepts && stores.length > 1) {
    row.innerHTML = `<label class="font-semibold">📍 Siêu thị:</label> <span class="text-sky-700 font-semibold">🌐 Tất cả siêu thị</span>${allToggle}`;
  } else if (stores.length > 1) {
    if (!kkPeriodDeptSelected || !stores.includes(kkPeriodDeptSelected)) kkPeriodDeptSelected = stores.includes(currentUser.dept) ? currentUser.dept : stores[0];
    row.innerHTML = `<label class="font-semibold">📍 Siêu thị:</label>
      <input id="kkPeriodDeptInput" value="${escapeHtml(kkPeriodDeptSelected)}" data-sdd-list="kkPeriodDeptDropdown" data-op-input="onKkPeriodDeptInputChanged" placeholder="Gõ tên siêu thị..." autocomplete="off" class="border rounded px-2 py-1 w-64">
      <div id="kkPeriodDeptDropdown" class="hidden sdd-dropdown" data-sdd-dropdown></div>${allToggle}`;
    sddSetOptions('kkPeriodDeptDropdown', stores);
  } else {
    kkPeriodDeptSelected = stores[0] || currentUser.dept || '';
    row.innerHTML = `<label class="font-semibold">📍 Siêu thị:</label> <span>${escapeHtml(kkPeriodDeptSelected)}</span>`;
  }
  // LỖI ĐÃ VÁ (12/2026, phát hiện qua ảnh demo — xem chú thích đầy đủ ở renderKkShelfConfigDeptRow()):
  // gọi lại NGAY TẠI ĐÂY để badge "📍 Bạn đang ở Siêu Thị" luôn khớp đúng giá trị MẶC ĐỊNH đầu tiên của
  // kkPeriodDeptSelected, không chỉ khi người dùng chủ động đổi qua onKkPeriodDeptInputChanged(). Badge
  // này PHẢN ÁNH ĐÚNG phạm vi Tab 5/6/8 (kkEffectiveDept()) — KHÔNG đổi theo kkPeriodShowAllDepts (cờ đó
  // chỉ ảnh hưởng riêng danh sách Tab 1 đang xem, không đổi "siêu thị context" dùng chung các tab khác).
  renderKkCurrentDeptBadge();
}
// toggleKkPeriodShowAllDepts() — MỚI, 12/2026, xem khai báo kkPeriodShowAllDepts ở trên.
function toggleKkPeriodShowAllDepts(el) {
  kkPeriodShowAllDepts = !!(el && el.checked);
  loadKkPeriodSessions();
}
function onKkPeriodDeptInputChanged() {
  const input = document.getElementById('kkPeriodDeptInput');
  const raw = (input?.value || '').trim();
  const stores = kkSelectableDepts(currentUser);
  if (!stores.includes(raw) || raw === kkPeriodDeptSelected) return;
  kkPeriodDeptSelected = raw;
  renderKkCurrentDeptBadge();
  loadKkPeriodSessions();
}

async function loadKkPeriodSessions() {
  renderKkPeriodDeptRow();
  // Nút "+ Tạo Kỳ Mới" — CHỈ hiện cho người có kiemKePeriodManage/admin (LỖI THẬT phát hiện qua demo
  // Playwright — tests/demo-stocktake-period.js: trước đây nút này luôn hiện tĩnh trong HTML, không bị
  // ẩn theo quyền, để người chỉ có quyền Gom Mã/Kiểm Đếm vẫn bấm được "Tạo"/"Kích Hoạt" dù server sẽ
  // chặn 403 — đúng lớp lỗi "nút hiện nhưng bấm không được" CLAUDE.md đã nhắc tránh).
  const canManage = canManageKiemKePeriodClient(currentUser);
  const openBtn = document.getElementById('btnKkPeriodOpenCreate');
  if (openBtn) openBtn.classList.toggle('hidden', !canManage);
  if (!canManage) {
    const box = document.getElementById('kkPeriodCreateBox');
    if (box) box.classList.add('hidden');
  }
  const body = document.getElementById('kkPeriodListBody');
  if (body) body.innerHTML = '<p class="text-gray-400 text-sm">Đang tải...</p>';
  kkPeriodBulkSelected.clear(); // tải lại danh sách mới — id cũ đã chọn có thể không còn tồn tại nữa
  try {
    // Gửi ?dept= bất cứ khi nào ô "📍 Siêu thị:" đang hiện dropdown (admin HOẶC người được gán bất kỳ quyền
    // nào trong 4 quyền theo siêu thị, xem kkSelectableDepts()) — KHÔNG chỉ riêng admin như trước (server
    // GET /sessions đã mở rộng tương ứng, xem routes/stocktake.js). kkPeriodShowAllDepts (MỚI, 12/2026) —
    // Admin bật "🌐 Xem Tất Cả Siêu Thị" thì gửi scope=manage-all THAY cho ?dept= đơn, bỏ qua
    // kkPeriodDeptSelected hoàn toàn cho đúng lượt tải này.
    const canPickDept = kkSelectableDepts(currentUser).length > 1;
    const useAllDepts = !!currentUser.perms?.admin && kkPeriodShowAllDepts && canPickDept;
    const qs = useAllDepts ? '?scope=manage-all' : (canPickDept ? `?dept=${encodeURIComponent(kkPeriodDeptSelected)}` : '');
    const res = await fetch(`/api/stocktake/sessions${qs}`);
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) { if (body) body.innerHTML = '<p class="text-red-500 text-sm">Không tải được danh sách kỳ kiểm kê.</p>'; return; }
    const data = await res.json();
    kkPeriodSessionsCache = Array.isArray(data.items) ? data.items : [];
    renderKkPeriodList();
  } catch (err) {
    if (body) body.innerHTML = '<p class="text-red-500 text-sm">Lỗi kết nối — thử lại.</p>';
  }
}

// ===== Tab "📦 Tồn Kho" (MỚI, 11/2026) — theo yêu cầu TRỰC TIẾP người dùng: "tôi không thấy chỗ nào
// đồng bộ tồn kho mã hàng giống ở kiểm soát... cho tôi một tab tồn kho để tôi kiểm tra được từng siêu
// thị hoặc nhiều siêu thị". Gọi GET /api/stocktake/system-inventory (routes/stocktake.js — tự suy phạm
// vi siêu thị SERVER-SIDE qua resolveKiemKeInventoryDepts(), client KHÔNG tự gửi/đoán danh sách siêu
// thị lên). Cache offline riêng key 'kkInventory' trong object store `systemInventory` (CÙNG store với
// 'cache'/'recon'/'report' đã có — xem khai báo kkOfflineInventoryCache ở trên).
// loadKkInventoryTab() — CACHE-FIRST, KHÔNG tự làm mới ngầm (MỚI, 12/2026, 2 đợt theo phản hồi TRỰC TIẾP
// người dùng: (1) kèm ảnh chụp tab đứng "Đang tải..." rất lâu — "tôi phải lấy được dữ liệu từ cơ sở dữ
// liệu của ứng dụng đã chứ... đồng bộ thì nó tự đồng bộ ngầm vào các tab khác rồi chứ"; (2) SAU ĐÓ —
// "cho phép tôi chọn ấn nút đồng bộ vì không phải ai cũng có quyền xem ở đây, nên bạn cho chủ động nhé":
// đổi từ tự động gọi API MỖI LẦN vào tab (dù chỉ đọc snapshot CSDL, không gọi thẳng API đối tác — xem
// chú thích tại GET /api/stocktake/system-inventory, routes/stocktake.js) sang CHỦ ĐỘNG — chỉ hiện bản
// cache gần nhất đã lưu trên máy, người xem tự bấm "🔄 Đồng Bộ" (syncKkInventoryTab(), ngay dưới) khi
// muốn làm mới. Quyền xem tab này đã gác riêng (canViewKkInventory, không phải ai cũng vào được) nên để
// người xem tự quyết định thời điểm gọi, không cần tự động mỗi lần mở tab.
function loadKkInventoryTab() {
  const statusEl = document.getElementById('kkInventoryStatusNote');
  const offlineEl = document.getElementById('kkInventoryOfflineNote');
  if (offlineEl) offlineEl.classList.add('hidden');
  const cachedFirst = getKkInventoryOfflineFallback();
  if (cachedFirst) {
    kkInventoryByDept = cachedFirst.byDept || {};
    if (statusEl) statusEl.textContent = '';
    if (offlineEl) {
      offlineEl.classList.remove('hidden');
      offlineEl.textContent = `Dữ liệu đã lưu lúc ${cachedFirst.cachedAt ? new Date(cachedFirst.cachedAt).toLocaleString('vi-VN') : '(không rõ)'} — bấm "🔄 Đồng Bộ" để lấy số mới nhất.`;
    }
  } else {
    kkInventoryByDept = {};
    if (statusEl) statusEl.textContent = 'Chưa có dữ liệu — bấm "🔄 Đồng Bộ" để tải.';
  }
  renderKkInventoryStoreOptions();
}
// syncKkInventoryTab() — gọi THẬT lên server khi người dùng bấm "🔄 Đồng Bộ" (tách khỏi loadKkInventoryTab()
// ở trên, xem chú thích đầy đủ tại đó) — CÙNG logic gọi mạng/xử lý lỗi/cache lại đã có trước đây, chỉ khác
// thời điểm gọi (chủ động, không tự động mỗi lần vào tab).
async function syncKkInventoryTab() {
  const statusEl = document.getElementById('kkInventoryStatusNote');
  const offlineEl = document.getElementById('kkInventoryOfflineNote');
  const btn = document.getElementById('btnKkInventorySync');
  if (offlineEl) offlineEl.classList.add('hidden');
  if (statusEl) statusEl.textContent = 'Đang đồng bộ...';
  if (btn) btn.disabled = true;
  const cachedFirst = getKkInventoryOfflineFallback();
  try {
    const res = await fetch('/api/stocktake/system-inventory');
    if (res.status === 401) return handleSessionExpired();
    if (res.ok) {
      const body = await res.json();
      kkInventoryByDept = body.byDept || {};
      await cacheKkInventoryOffline(kkInventoryByDept);
      if (statusEl) statusEl.textContent = `Đã đồng bộ lúc ${new Date().toLocaleString('vi-VN')}.`;
    } else {
      const err = await res.json().catch(() => ({}));
      if (statusEl) statusEl.textContent = err.error || 'Không đồng bộ được — thử lại.';
      if (!cachedFirst) kkInventoryByDept = {};
    }
  } catch (err) {
    // Mất mạng thật (TypeError của fetch) — ĐÃ hiện cache ở trên (nếu có) thì giữ nguyên, chỉ báo lỗi.
    if (statusEl) statusEl.textContent = cachedFirst ? 'Mất kết nối — vẫn đang hiện bản cache cũ.' : 'Mất kết nối và chưa có dữ liệu đã lưu trước đó.';
    if (!cachedFirst) kkInventoryByDept = {};
  } finally {
    if (btn) btn.disabled = false;
  }
  renderKkInventoryStoreOptions();
}
async function cacheKkInventoryOffline(byDept) {
  try {
    const db = await openShelfOfflineDb();
    const entry = { key: 'kkInventory', byDept, cachedAt: new Date().toISOString() };
    await shelfOfflineTx(db, 'systemInventory', 'readwrite', s => s.put(entry));
    kkOfflineInventoryCache = entry;
  } catch (err) { /* IndexedDB không khả dụng — bỏ qua, màn vẫn dùng được khi còn mạng */ }
}
function getKkInventoryOfflineFallback() { return kkOfflineInventoryCache; }
// kkReportCacheKey()/cacheKkReportOffline()/getKkReportOfflineFallback() (MỚI, 12/2026, theo yêu cầu
// người dùng "tôi cần cái này để có báo cáo nhanh") — CÙNG khuôn cacheKkInventoryOffline() ngay trên,
// khác ở chỗ có thêm `compareSessionIds` làm 1 phần khoá khớp (báo cáo đổi hẳn số liệu theo tổ hợp
// "So Sánh Với Kỳ Khác" đang chọn, không chỉ theo sessionId) — xem khai báo kkOfflineReportCache.
function kkReportCacheKey(compareSessionIds) {
  return (Array.isArray(compareSessionIds) ? compareSessionIds : []).slice().sort((a, b) => a - b).join(',');
}
async function cacheKkReportOffline(sessionId, compareSessionIds, data) {
  try {
    const db = await openShelfOfflineDb();
    const entry = { key: 'kkReport', sessionId, compareKey: kkReportCacheKey(compareSessionIds), data, cachedAt: new Date().toISOString() };
    await shelfOfflineTx(db, 'systemInventory', 'readwrite', s => s.put(entry));
    kkOfflineReportCache = entry;
  } catch (err) { /* IndexedDB không khả dụng — bỏ qua, màn vẫn dùng được khi còn mạng */ }
}
function getKkReportOfflineFallback(sessionId, compareSessionIds) {
  const c = kkOfflineReportCache;
  if (!c || c.sessionId !== sessionId || c.compareKey !== kkReportCacheKey(compareSessionIds)) return null;
  return c;
}
// Ô chọn siêu thị (renderMultiSelectDropdown(), core.js) — giữ nguyên lựa chọn cũ nếu vẫn còn hợp lệ
// sau khi tải lại dữ liệu, ngược lại mặc định chọn TẤT CẢ siêu thị đang xem được (để hiện ngay, không
// bắt người dùng tự chọn lại từ rỗng mỗi lần vào tab).
function renderKkInventoryStoreOptions() {
  const depts = Object.keys(kkInventoryByDept).sort((a, b) => a.localeCompare(b, 'vi'));
  const msEl = document.getElementById('kkInventoryStoreMultiSelect');
  if (!msEl) return;
  const prevSelected = getMultiSelectValues('kkInventoryStoreMultiSelect').filter(d => depts.includes(d));
  const initialSelected = prevSelected.length ? prevSelected : depts;
  renderMultiSelectDropdown('kkInventoryStoreMultiSelect', depts, initialSelected, {
    placeholder: 'Tìm siêu thị...',
    emptyText: 'Chưa chọn siêu thị nào — chọn ít nhất 1 để xem tồn kho.',
    allToggle: true,
    onChange: () => renderKkInventoryStoresBody()
  });
  renderKkInventoryStoresBody();
}
// LỖI THẬT phát hiện 12/2026 (phản hồi TRỰC TIẾP người dùng: "ấn tồn kho cũng treo"/"treo ứng dụng
// luôn", kèm ảnh màn hình trắng xoá trên mobile — desktop mạnh hơn thì tự qua được, mobile yếu hơn thì
// đứng hẳn): hàm này TRƯỚC ĐÂY dựng HTML cho TẤT CẢ siêu thị đang chọn (mặc định CHỌN SẴN TẤT CẢ — xem
// renderKkInventoryStoreOptions() ở trên, "chưa tự tay chọn gì" KHÔNG có nghĩa là 0 siêu thị, mà là toàn
// bộ siêu thị xem được) trong ĐÚNG 1 lần gán innerHTML — người được xem nhiều chục siêu thị (admin/
// kiemKeInventoryView rộng), mỗi siêu thị có thể hàng trăm-nghìn dòng tồn kho, dựng + sort + nối chuỗi +
// parse HTML TẤT CẢ cùng lúc chặn hẳn luồng chính đủ lâu để trình duyệt coi là "không phản hồi" — rõ nhất
// trên thiết bị yếu (điện thoại) dù vẫn CÙNG 1 nguyên nhân trên desktop (chỉ đỡ hơn vì máy khoẻ hơn).
// Vá: dựng + chèn TỪNG siêu thị 1, nhường lại luồng chính cho trình duyệt vẽ/phản hồi thao tác giữa mỗi
// lượt (requestAnimationFrame) — vẫn hiện ĐỦ dữ liệu y hệt như cũ, chỉ khác ở chỗ hiện DẦN thay vì
// dựng xong mới hiện hết 1 lúc. kkInventoryRenderToken huỷ lượt render CŨ nếu người dùng đổi lựa chọn
// siêu thị trước khi lượt trước kịp vẽ xong (tránh 2 lượt chèn chồng nhau).
let kkInventoryRenderToken = 0;
// LỖI THẬT phát hiện 12/2026 (phản hồi TRỰC TIẾP người dùng, kèm ảnh chụp "Aw, Snap!" — trình duyệt
// mobile SẬP HẲN tiến trình vẽ trang, không chỉ "đứng/không phản hồi"): bản vá trước đó (dựng + chèn
// TỪNG siêu thị 1 qua requestAnimationFrame, xem renderKkInventoryStoresBody() ngay dưới) chỉ giải
// quyết đúng vấn đề "luồng chính bị chặn" — KHÔNG giải quyết được nguyên nhân gốc là TỔNG SỐ NÚT DOM quá
// lớn (mỗi siêu thị có thể hàng trăm-nghìn dòng tồn kho × tới 35 siêu thị cùng lúc khi chọn "Tất cả" =
// có thể hàng chục-trăm nghìn thẻ <tr>) — dù chèn RẢI RA theo thời gian, tổng bộ nhớ DOM cuối cùng vẫn y
// hệt như cũ, đủ để trình duyệt (nhất là tiến trình kết xuất trên di động, bộ nhớ hạn chế hơn desktop)
// crash hẳn ("Aw, Snap!" là lỗi tiến trình kết xuất Chrome hết bộ nhớ, không phải lỗi mạng/dữ liệu). Vá
// triệt để theo đúng đề xuất người dùng: KHÔNG dựng bảng chi tiết từng dòng tồn kho ở màn này nữa — chỉ
// hiện SỐ LƯỢNG mã hàng đã đồng bộ cho mỗi siêu thị (đã có sẵn nhãn "📦 X mã hàng đã đồng bộ"). Dữ liệu
// chi tiết đầy đủ (Mã Hàng/Mã Vạch/Tên Hàng/Tồn Kho) vẫn xem được qua "📥 Xuất Excel" (exportKkInventoryExcel(),
// ngay dưới) — xuất THẲNG từ kkInventoryByDept đã có sẵn trong bộ nhớ, không cần gọi lại server.
function renderKkInventoryStoreCard(dept) {
  const entry = kkInventoryByDept[dept];
  const rows = (entry && Array.isArray(entry.rows)) ? entry.rows : [];
  const syncNote = entry && entry.fetchedAt
    ? `<span class="text-emerald-700">✅ Đã đồng bộ lúc: ${escapeHtml(new Date(entry.fetchedAt).toLocaleString('vi-VN'))}</span>`
    : `<span class="text-amber-700">⚠️ Chưa có dữ liệu đồng bộ cho siêu thị này — quét mã offline ở Gom Mã/Kiểm Đếm/Kiểm Soát có thể không tra ra tên hàng.</span>`;
  return `
    <div class="bg-white border rounded p-3">
      <div class="flex items-center justify-between flex-wrap gap-1">
        <h4 class="font-bold text-sm text-gray-800">🏬 ${escapeHtml(dept)}</h4>
        <div class="flex items-center gap-2 flex-wrap text-[11px]">
          <span class="font-semibold text-sky-700">📦 ${rows.length.toLocaleString('vi-VN')} mã hàng đã đồng bộ</span>
          <span>${syncNote}</span>
        </div>
      </div>
    </div>`;
}
async function renderKkInventoryStoresBody() {
  const body = document.getElementById('kkInventoryStoresBody');
  if (!body) return;
  const selected = getMultiSelectValues('kkInventoryStoreMultiSelect');
  if (!selected.length) {
    body.innerHTML = '<p class="text-gray-400 text-sm">Chọn ít nhất 1 siêu thị ở trên để xem tồn kho.</p>';
    return;
  }
  const myToken = ++kkInventoryRenderToken;
  body.innerHTML = '';
  for (const dept of selected) {
    if (myToken !== kkInventoryRenderToken) return; // đã có lượt chọn mới hơn đè lên, dừng lượt cũ ngay
    const wrap = document.createElement('div');
    wrap.innerHTML = renderKkInventoryStoreCard(dept);
    body.appendChild(wrap.firstElementChild);
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
}
// exportKkInventoryExcel() — xuất TOÀN BỘ các siêu thị người này được xem (resolveKiemKeInventoryDepts(),
// routes/stocktake.js — KHÔNG lệ thuộc đang chọn gì ở ô multi-select lọc hiển thị phía trên).
//
// LỖI THẬT PRODUCTION đã vá (12/2026, người dùng báo "xuất Excel tồn kho... không xử lý, không xuất
// được", lỗi thật nhận được khi ép hiện: "Failed to fetch"): bản CŨ đóng gói TOÀN BỘ rows của MỌI siêu
// thị đang cache ở kkInventoryByDept (có thể hàng trăm nghìn dòng với 30+ siêu thị, mỗi siêu thị hàng
// chục nghìn mã hàng) thành 1 payload JSON khổng lồ rồi POST qua downloadMultiSheetXlsxFromServer() —
// vượt xa giới hạn `express.json({limit:'5mb'})` (server.js) và quá nặng để tải lên ổn định qua mạng di
// động, nên request luôn thất bại giữa chừng. SỬA TẬN GỐC: không còn tự dựng/tải lên payload nào nữa —
// gọi THẲNG route GET mới /api/stocktake/system-inventory/export-xlsx (dựng file .xlsx NGAY TRÊN SERVER
// từ dữ liệu đã có sẵn trong CSDL, dùng chung downloadFileFromServerGet() — cùng cách xử lý lỗi/401 như
// mọi lượt tải file khác trong app). Không còn cần đọc kkInventoryByDept ở đây nữa (server tự truy vấn
// lại đúng phạm vi siêu thị người dùng được xem, không tin dữ liệu client đang cache).
function exportKkInventoryExcel() {
  downloadFileFromServerGet('/api/stocktake/system-inventory/export-xlsx', `TonKhoHeThong_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

const KK_LOAI_KY_LABEL = { GOM_MA: 'Gom Mã', THONG_KE: 'Kiểm Kê' };
// kkNewLoaiKySelected (MỚI, 12/2026, chuyển #kkNewLoaiKy từ <select> sang sdd* theo yêu cầu người dùng
// "chuyển hết sang dạng drop down searchable") — widget sdd* chỉ ghi input.value = label khi chọn (xem
// chú thích sddSetOptions() ở core.js), không có "value" riêng, nên phải tự giữ 1 biến state độc lập
// (thay cho việc đọc trực tiếp DOM .value như select cũ).
let kkNewLoaiKySelected = 'GOM_MA';
// kkNewCreateBoth (MỚI, 12/2026, theo yêu cầu người dùng "tôi muốn chọn được cả kiểm kê và gom mã để tạo
// cho nhanh và hai kỳ vẫn kết thúc riêng") — true = submitCreateKkPeriod() tạo CẢ 2 loại kỳ (Gom Mã +
// Kiểm Kê) cùng lúc cho (các) siêu thị đã chọn, thay vì chỉ đúng loại đang chọn ở ô "Loại:". Mỗi loại kỳ
// vẫn là 1 bản ghi/1 vòng đời đóng-mở HOÀN TOÀN riêng (KHÔNG dùng chung batchId giữa 2 loại — đóng kỳ
// này KHÔNG được kéo theo đóng kỳ kia, xem closeSessionBatch()/lib/stocktakeEngine.js chỉ cascade đúng
// các "anh em" CÙNG batchId, và batchId ở đây luôn được sinh RIÊNG cho từng loại kỳ) — chỉ gộp chung
// THAO TÁC TẠO cho đỡ phải bấm "+ Tạo Kỳ Mới" 2 lần.
let kkNewCreateBoth = false;
function toggleKkNewCreateBoth(checkbox) {
  kkNewCreateBoth = !!checkbox?.checked;
  renderKkNewStoresPicker();
}
function kkNewCreateBothLoaiKyList() { return kkNewCreateBoth ? Object.keys(KK_LOAI_KY_LABEL) : [kkNewLoaiKySelected || 'GOM_MA']; }
function kkLoaiKyOptionLabel(key) { return `Loại: ${KK_LOAI_KY_LABEL[key] || key}`; }
function renderKkNewLoaiKyOptions() {
  sddSetOptions('kkNewLoaiKyDropdown', Object.keys(KK_LOAI_KY_LABEL).map(k => ({ value: k, label: kkLoaiKyOptionLabel(k) })));
}
function onKkNewLoaiKyInputChanged() {
  const raw = (document.getElementById('kkNewLoaiKyInput')?.value || '').trim();
  const matched = Object.keys(KK_LOAI_KY_LABEL).find(k => kkLoaiKyOptionLabel(k) === raw);
  if (!matched) return;
  kkNewLoaiKySelected = matched;
  renderKkNewStoresPicker();
}
const KK_TRANG_THAI_BADGE = {
  NHAP: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700">📝 Nháp</span>',
  DANG_HOAT_DONG: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700">🟢 Đang hoạt động</span>',
  DA_CHOT: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-200 text-gray-600">⚪ Đã chốt</span>'
};
function renderKkPeriodList() {
  const body = document.getElementById('kkPeriodListBody');
  if (!body) return;
  const canManage = canManageKiemKePeriodClient(currentUser);
  // showDept (MỚI, 12/2026, xem kkPeriodShowAllDepts) — "🌐 Xem Tất Cả Siêu Thị" gộp NHIỀU siêu thị vào
  // CÙNG 1 danh sách, nên mỗi dòng phải tự nêu rõ thuộc siêu thị nào (khác chế độ thường, đã ngầm hiểu
  // "đúng siêu thị đang chọn ở ô 📍 Siêu thị:" nên không cần lặp lại trên từng dòng).
  const showDept = !!currentUser.perms?.admin && kkPeriodShowAllDepts;
  const items = kkPeriodSessionsCache
    .filter(s => !kkPeriodLoaiFilter || s.loaiKy === kkPeriodLoaiFilter)
    .slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  if (!items.length) {
    body.innerHTML = '<p class="text-gray-400 text-sm">Chưa có kỳ kiểm kê nào — bấm "+ Tạo Kỳ Mới" ở trên để bắt đầu.</p>';
    updateKkPeriodBulkBarState();
    return;
  }
  body.innerHTML = items.map(s => {
    const actions = [];
    if (canManage && s.trangThai === 'NHAP') {
      actions.push(`<button type="button" data-op="activateKkPeriod" data-arg0="${s.id}" class="px-2 py-1 rounded bg-cyan-700 text-white text-xs font-bold">▶ Kích Hoạt</button>`);
    }
    // Đóng Kỳ/Mở Lại (12/2026, ĐỔI sang check theo ĐÚNG siêu thị của dòng này — canCloseKiemKePeriodForDeptClient/
    // canReopenKiemKePeriodForDeptClient — thay vì canManage/canReopenKk phẳng cũ, theo yêu cầu người dùng "cho
    // thêm mục quyền đóng mở kỳ kiểm kê có chọn 1 hoặc nhiều siêu thị hoặc all siêu thị"). Vẫn giữ y hệt
    // hành vi cũ cho người có kiemKePeriodManage/admin (xem canCloseKiemKePeriodForDeptClient()).
    if (canCloseKiemKePeriodForDeptClient(currentUser, s.dept) && s.trangThai === 'DANG_HOAT_DONG') {
      actions.push(`<button type="button" data-op="closeKkPeriod" data-arg0="${s.id}" class="px-2 py-1 rounded border border-red-300 text-red-700 text-xs font-bold">🔒 Đóng Kỳ</button>`);
    }
    if (canReopenKiemKePeriodForDeptClient(currentUser, s.dept) && s.trangThai === 'DA_CHOT') {
      actions.push(`<button type="button" data-op="reopenKkPeriod" data-arg0="${s.id}" class="px-2 py-1 rounded border border-cyan-400 text-cyan-700 text-xs font-bold">↩️ Mở Lại</button>`);
    }
    // Sửa (MỌI trạng thái) / Xoá (Nháp, HOẶC Đang hoạt động nhưng CHƯA có dữ liệu quét nào — MỞ RỘNG
    // theo phản hồi người dùng thật "kỳ Gom Mã này chưa thực hiện, chưa có dữ liệu gì phải xoá nữa chứ",
    // xem deleteDraftSession() ở lib/stocktakeEngine.js) — MỚI 12/2026, theo yêu cầu người dùng "cho tôi
    // có nút sửa, có nút xóa kỳ kiểm kê". `s.hasData` do server tính sẵn (GET /sessions), CHỈ có mặt trên
    // session Đang hoạt động — session Nháp/Đã chốt không có field này (`undefined`, coi như falsy).
    const deletable = canManage && (s.trangThai === 'NHAP' || (s.trangThai === 'DANG_HOAT_DONG' && !s.hasData));
    if (canManage) {
      actions.push(`<button type="button" data-op="editKkPeriodClick" data-arg0="${s.id}" class="px-2 py-1 rounded border border-gray-300 text-gray-700 text-xs font-bold">✏️ Sửa</button>`);
      if (deletable) {
        actions.push(`<button type="button" data-op="deleteKkPeriodClick" data-arg0="${s.id}" class="px-2 py-1 rounded border border-red-300 text-red-600 text-xs font-bold">🗑️ Xoá</button>`);
      }
    }
    const thoiGian = [s.thoiGianBatDau, s.thoiGianKetThuc].filter(Boolean).join(' – ');
    // Checkbox Xoá Hàng Loạt (MỚI, 12/2026, xem kkPeriodBulkSelected ở trên) — CHỈ hiện ở dòng được phép
    // xoá (cùng điều kiện nút "🗑️ Xoá" đơn lẻ), KHÔNG phụ thuộc cùng batchId hay không.
    const bulkCb = deletable
      ? `<input type="checkbox" data-kk-period-id="${s.id}" data-op-change="toggleKkPeriodBulkSelect" data-arg0="${s.id}" class="shrink-0 mt-1" ${kkPeriodBulkSelected.has(s.id) ? 'checked' : ''}>`
      : '';
    return `<div class="bg-white border rounded p-3 flex items-start justify-between gap-2 flex-wrap">
      <div class="min-w-0 flex items-start gap-2">
        ${bulkCb}
        <div class="min-w-0">
          <div class="font-bold text-sm">${escapeHtml(s.tenKy || '')}</div>
          ${showDept ? `<div class="text-xs font-semibold text-sky-700">🏬 ${escapeHtml(s.dept || '')}</div>` : ''}
          <div class="text-xs text-gray-500">Loại: ${KK_LOAI_KY_LABEL[s.loaiKy] || escapeHtml(s.loaiKy || '')}${thoiGian ? ' · ' + escapeHtml(thoiGian) : ''}</div>
          ${s.batchSiblingCount ? `<div class="text-[11px] text-sky-700 font-semibold mt-0.5">📦 Tạo cùng đợt với ${s.batchSiblingCount - 1} siêu thị khác — bấm "${s.trangThai === 'NHAP' ? '▶ Kích Hoạt' : s.trangThai === 'DANG_HOAT_DONG' ? '🔒 Đóng Kỳ' : '↩️ Mở Lại'}" ở ĐÂY áp dụng luôn cho CẢ NHÓM, không còn tách riêng từng siêu thị.</div>` : ''}
        </div>
      </div>
      <div class="flex items-center gap-2 flex-wrap">
        ${KK_TRANG_THAI_BADGE[s.trangThai] || ''}
        ${actions.join('')}
      </div>
    </div>`;
  }).join('');
  updateKkPeriodBulkBarState();
}
// toggleKkPeriodBulkSelect()/toggleKkPeriodBulkSelectAll()/updateKkPeriodBulkBarState()/
// deleteSelectedKkPeriods() (MỚI, 12/2026) — xem chú thích đầy đủ ở khai báo kkPeriodBulkSelected (trên
// cùng file) + nút "🗑️ Xoá Các Kỳ Đã Chọn" (kiemKeSection.html, #kkPeriodBulkBar). CÙNG khuôn
// toggleKkShelfLockSelect()/updateKkShelfLockBulkBarState() (Tab 5) đã có — chỉ khác hành động cuối
// (xoá thay vì khoá/mở khoá) và KHÔNG có route bulk riêng (gọi lại ĐÚNG DELETE /sessions/:id hiện có,
// lần lượt từng id — tần suất dùng thấp, admin dọn dẹp 1 lần, không cần route bulk mới).
function toggleKkPeriodBulkSelect(idStr) {
  const id = Number(idStr);
  if (kkPeriodBulkSelected.has(id)) kkPeriodBulkSelected.delete(id); else kkPeriodBulkSelected.add(id);
  updateKkPeriodBulkBarState();
}
function toggleKkPeriodBulkSelectAll(el) {
  const listBody = document.getElementById('kkPeriodListBody');
  const checked = !!(el && el.checked);
  if (listBody) {
    listBody.querySelectorAll('input[type="checkbox"][data-kk-period-id]').forEach((cbEl) => {
      cbEl.checked = checked;
      const id = Number(cbEl.dataset.kkPeriodId);
      if (checked) kkPeriodBulkSelected.add(id); else kkPeriodBulkSelected.delete(id);
    });
  }
  updateKkPeriodBulkBarState();
}
function updateKkPeriodBulkBarState() {
  const bar = document.getElementById('kkPeriodBulkBar');
  if (!bar) return;
  const listBody = document.getElementById('kkPeriodListBody');
  const deletableCount = listBody ? listBody.querySelectorAll('input[type="checkbox"][data-kk-period-id]').length : 0;
  bar.classList.toggle('hidden', deletableCount === 0);
  const n = kkPeriodBulkSelected.size;
  const countEl = bar.querySelector('[data-role="count"]');
  if (countEl) countEl.textContent = n > 0 ? `Đã chọn ${n} kỳ` : '';
  bar.querySelectorAll('button[data-bulk-btn]').forEach((btn) => {
    btn.disabled = n === 0;
    btn.classList.toggle('opacity-40', n === 0);
    btn.classList.toggle('cursor-not-allowed', n === 0);
  });
  const selectAllCb = bar.querySelector('input[type="checkbox"][data-op-change="toggleKkPeriodBulkSelectAll"]');
  if (selectAllCb) {
    selectAllCb.checked = deletableCount > 0 && n >= deletableCount;
    selectAllCb.indeterminate = n > 0 && n < deletableCount;
  }
}
async function deleteSelectedKkPeriods() {
  const ids = Array.from(kkPeriodBulkSelected);
  if (!ids.length) return;
  if (!confirm(`Xoá hẳn ${ids.length} kỳ đã chọn? Không thể hoàn tác. (Kỳ nào cùng đợt tạo với kỳ khác trong lúc chọn thì vẫn bị xoá theo cả nhóm luôn, kể cả khi chưa tick riêng kỳ đó.)`)) return;
  let okCount = 0;
  let siblingCascadeCount = 0;
  const failures = [];
  for (const id of ids) {
    const item = kkPeriodSessionsCache.find(s => s.id === id);
    try {
      const res = await fetch(`/api/stocktake/sessions/${id}`, { method: 'DELETE' });
      if (res.status === 401) return handleSessionExpired();
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        okCount++;
        if (Array.isArray(data.siblings)) siblingCascadeCount += data.siblings.filter(sib => sib.ok).length;
      } else if (res.status === 404) {
        // Đã bị xoá THEO (cascade từ 1 id khác CÙNG batch, cũng nằm trong lượt chọn này, xử lý trước đó)
        // — không phải lỗi thật, không báo vào failures.
        okCount++;
      } else {
        failures.push(`${item ? item.tenKy : `#${id}`}: ${data.error || 'lỗi không rõ'}`);
      }
    } catch (err) {
      failures.push(`${item ? item.tenKy : `#${id}`}: lỗi kết nối`);
    }
  }
  kkPeriodBulkSelected.clear();
  await loadKkPeriodSessions();
  let msg = `Đã xoá ${okCount}/${ids.length} kỳ đã chọn` + (siblingCascadeCount ? ` (kèm ${siblingCascadeCount} kỳ "anh em" cùng đợt bị xoá theo, không tính riêng ở trên)` : '') + '.';
  if (failures.length) msg += `\n\nKhông xoá được:\n${failures.join('\n')}`;
  alert(msg);
}

function setKkPeriodLoaiFilter(loai) {
  kkPeriodLoaiFilter = loai || '';
  const map = { '': 'btnKkPeriodFilterAll', GOM_MA: 'btnKkPeriodFilterGomMa', THONG_KE: 'btnKkPeriodFilterThongKe' };
  Object.entries(map).forEach(([l, id]) => {
    const btn = document.getElementById(id);
    if (btn) btn.className = `px-3 py-1 rounded-full font-semibold ${l === kkPeriodLoaiFilter ? 'bg-cyan-700 text-white' : 'bg-gray-200 text-gray-700'}`;
  });
  renderKkPeriodList();
}

// editingKkPeriodId (MỚI, 12/2026) — null = form đang ở chế độ "+ Tạo Kỳ Mới" bình thường; set id = form
// TÁI DÙNG y hệt khung "+ Tạo Kỳ Mới" nhưng chuyển sang chế độ Sửa (ẩn ô chọn siêu thị/loại kỳ — KHÔNG
// đổi dept/loaiKy sau khi tạo, xem editSessionMeta() lib/stocktakeEngine.js — chỉ còn Tên Kỳ/Thời Gian).
let editingKkPeriodId = null;
function toggleKkPeriodCreateBox() {
  const box = document.getElementById('kkPeriodCreateBox');
  const openBtn = document.getElementById('btnKkPeriodOpenCreate');
  if (!box) return;
  const show = box.classList.contains('hidden');
  box.classList.toggle('hidden', !show);
  if (openBtn) openBtn.classList.toggle('hidden', show);
  if (show) {
    editingKkPeriodId = null;
    setKkPeriodFormEditMode(false);
    const tenKy = document.getElementById('kkNewTenKy');
    const batDau = document.getElementById('kkNewBatDau');
    const ketThuc = document.getElementById('kkNewKetThuc');
    if (tenKy) tenKy.value = '';
    if (batDau) batDau.value = '';
    if (ketThuc) ketThuc.value = '';
    kkNewLoaiKySelected = 'GOM_MA';
    kkNewCreateBoth = false;
    renderKkNewLoaiKyOptions();
    const loaiKyInput = document.getElementById('kkNewLoaiKyInput');
    if (loaiKyInput) loaiKyInput.value = kkLoaiKyOptionLabel(kkNewLoaiKySelected);
    const createBothCheckbox = document.getElementById('kkNewCreateBothLoai');
    if (createBothCheckbox) createBothCheckbox.checked = false;
    renderKkNewStoresPicker();
  }
}
// setKkPeriodFormEditMode(isEdit) — ẩn/hiện đúng phần "chọn loại kỳ + chọn siêu thị" (CHỈ có ý nghĩa lúc
// TẠO MỚI) và đổi nhãn tiêu đề/nút Lưu cho khớp 2 chế độ, dùng CHUNG 1 khung HTML thay vì tạo khung riêng.
function setKkPeriodFormEditMode(isEdit) {
  const loaiWrap = document.getElementById('kkNewLoaiKyWrap');
  const storesWrap = document.getElementById('kkNewStoresWrap');
  if (loaiWrap) loaiWrap.classList.toggle('hidden', isEdit);
  if (storesWrap) storesWrap.classList.toggle('hidden', isEdit);
  const title = document.getElementById('kkPeriodCreateBoxTitle');
  if (title) title.textContent = isEdit ? '✏️ Sửa Kỳ Kiểm Kê' : '+ Tạo Kỳ Mới';
  const submitBtn = document.getElementById('btnSubmitKkPeriod');
  if (submitBtn) submitBtn.textContent = isEdit ? 'Lưu' : 'Tạo (Nháp)';
}
function editKkPeriodClick(idStr) {
  const id = Number(idStr);
  const item = kkPeriodSessionsCache.find(s => s.id === id);
  if (!item) return;
  editingKkPeriodId = id;
  const box = document.getElementById('kkPeriodCreateBox');
  const openBtn = document.getElementById('btnKkPeriodOpenCreate');
  if (box) box.classList.remove('hidden');
  if (openBtn) openBtn.classList.add('hidden');
  setKkPeriodFormEditMode(true);
  const tenKy = document.getElementById('kkNewTenKy');
  const batDau = document.getElementById('kkNewBatDau');
  const ketThuc = document.getElementById('kkNewKetThuc');
  if (tenKy) tenKy.value = item.tenKy || '';
  if (batDau) batDau.value = item.thoiGianBatDau || '';
  if (ketThuc) ketThuc.value = item.thoiGianKetThuc || '';
  tenKy?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
// deleteKkPeriodClick() — xoá "cả nhóm" (MỚI, 12/2026, theo yêu cầu người dùng "Sửa, xóa, kích hoạt cho
// kỳ và ảnh hưởng all st thuộc kỳ đó"): server (deleteDraftSessionBatch(), lib/stocktakeEngine.js) tự xoá
// LUÔN mọi kỳ "anh em" cùng batchId (nếu có) — hiện rõ kết quả qua showKkPeriodSiblingsResult() CÙNG khuôn
// Kích Hoạt/Đóng Kỳ/Mở Lại ngay trên. Hộp xác nhận cảnh báo trước nếu kỳ này thuộc 1 batch (kiểm qua
// item.batchId — đã có sẵn trên dòng client cache, KHÔNG cần hỏi server trước).
async function deleteKkPeriodClick(idStr) {
  const id = Number(idStr);
  const item = kkPeriodSessionsCache.find(s => s.id === id);
  if (!item) return;
  const warnBatch = item.batchId ? ' CẢ NHÓM siêu thị cùng kỳ (nếu tạo chung đợt) sẽ bị xoá theo luôn.' : '';
  if (!confirm(`Xoá hẳn kỳ "${item.tenKy}"? Không thể hoàn tác.${warnBatch}`)) return;
  try {
    const res = await fetch(`/api/stocktake/sessions/${id}`, { method: 'DELETE' });
    if (res.status === 401) return handleSessionExpired();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { alert(data.error || 'Không xoá được kỳ kiểm kê'); return; }
    await loadKkPeriodSessions();
    showKkPeriodSiblingsResult(data, 'xoá', 'Không xoá được');
  } catch (err) {
    alert('Lỗi kết nối — thử lại.');
  }
}

// renderKkNewStoresPicker() (12/2026, MỚI — theo yêu cầu người dùng "cho phép chọn nhiều/tất cả siêu
// thị lúc Tạo Kỳ Mới, siêu thị nào đã kiểm kê trong kỳ chưa đóng rồi thì không chọn lại được"): CHỈ hiện
// cho admin (người thường luôn tạo cho đúng 1 siêu thị của mình — kkEffectiveDept(), giữ nguyên hành vi
// cũ, không cần chọn gì). Dùng renderMultiSelectDropdown() (core.js, searchable — ĐÚNG quy ước CLAUDE.md
// "không dùng <datalist> native") thay vì 1 dropdown đơn. Siêu thị đã có kỳ CÙNG loaiKy đang chọn mà
// CHƯA ĐÓNG (Nháp/Đang hoạt động — GET /sessions/open-depts) bị LOẠI khỏi danh sách chọn được, liệt kê
// rõ ở ghi chú dưới để admin hiểu tại sao thiếu — không phải lỗi/thiếu dữ liệu.
async function renderKkNewStoresPicker() {
  const wrap = document.getElementById('kkNewStoresWrap');
  if (!wrap) return;
  if (!currentUser.perms?.admin) { wrap.classList.add('hidden'); return; }
  wrap.classList.remove('hidden');
  // kkNewCreateBoth (MỚI, 12/2026) — khi tick "Tạo đồng thời cả 2 loại", 1 siêu thị bị loại khỏi danh
  // sách chọn được nếu CÒN KỲ CHƯA ĐÓNG ở BẤT KỲ loại nào trong 2 loại (không chỉ đúng loại đang chọn ở
  // ô "Loại:" như trước) — vì submitCreateKkPeriod() sẽ tạo CẢ 2 loại cho siêu thị đó, tạo loại nào đang
  // bị chặn cũng sẽ lỗi.
  const loaiKyList = kkNewCreateBothLoaiKyList();
  const noteEl = document.getElementById('kkNewStoresBlockedNote');
  if (noteEl) noteEl.textContent = 'Đang tải danh sách siêu thị...';
  let blockedItems = [];
  try {
    const results = await Promise.all(loaiKyList.map(async (loaiKy) => {
      const res = await fetch(`/api/stocktake/sessions/open-depts?loaiKy=${encodeURIComponent(loaiKy)}`);
      if (res.status === 401) { handleSessionExpired(); return []; }
      const data = await res.json();
      return res.ok && Array.isArray(data.items) ? data.items.map(it => ({ ...it, loaiKy })) : [];
    }));
    blockedItems = results.flat();
  } catch (err) { /* lỗi mạng — không chặn, chỉ không loại được siêu thị nào (an toàn hơn cho phép tạo
    nhầm hơn là chặn hẳn không tạo được kỳ nào — server vẫn tự chặn lại ở buildNewSession() nếu có). */ }
  // So khớp CHUẨN HOÁ (NFC + gộp khoảng trắng + trim) thay vì Set.has() thô — cùng lý do/khuôn sameDept()
  // ở lib/stocktakeEngine.js (xem chú thích đầy đủ tại đó): dữ liệu kỳ cũ có thể lưu tên siêu thị lệch 1
  // chút Unicode so với danh mục hiện tại, nhìn giống hệt nhau nhưng so khớp thô ra sai kết quả.
  const normKkDept = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const blockedDeptsNorm = new Set(blockedItems.map(it => normKkDept(it.dept)));
  const stores = (DB.stores || []).slice().sort((a, b) => a.localeCompare(b, 'vi'));
  const selectableStores = stores.filter(s => !blockedDeptsNorm.has(normKkDept(s)));
  renderMultiSelectDropdown('kkNewStoresMultiSelect', selectableStores, [], {
    placeholder: '🔍 Tìm siêu thị để thêm...',
    emptyText: 'Chưa chọn siêu thị nào.'
  });
  if (noteEl) {
    // Gộp theo siêu thị (1 siêu thị có thể bị chặn ở 1 HOẶC CẢ 2 loại kỳ khi kkNewCreateBoth bật) — liệt
    // kê rõ từng loại đang chặn thay vì lặp lại cùng 1 siêu thị 2 dòng.
    const byDept = new Map();
    blockedItems.forEach(it => {
      const key = normKkDept(it.dept);
      if (!byDept.has(key)) byDept.set(key, { dept: it.dept, loaiLabels: [] });
      byDept.get(key).loaiLabels.push(`${KK_LOAI_KY_LABEL[it.loaiKy] || it.loaiKy}: ${TRANG_THAI_LABEL_VN[it.trangThai] || it.trangThai}`);
    });
    const deptCount = byDept.size;
    noteEl.textContent = deptCount
      ? `⚠️ ${deptCount} siêu thị đã có kỳ chưa đóng, không chọn lại được ở đây: ${[...byDept.values()].map(v => `${escapeHtml(v.dept)} (${v.loaiLabels.map(escapeHtml).join(', ')})`).join('; ')}. Muốn làm tiếp đúng kỳ cũ thì vào danh sách kỳ bên dưới, không tạo kỳ mới cho siêu thị đó.`
      : '';
  }
}
function selectAllKkNewStores() {
  const c = document.getElementById('kkNewStoresMultiSelect');
  if (!c || !c._gmsItems) return;
  c._gmsItems.forEach(it => c._gmsSelected.add(it.value));
  c._gmsRenderChips();
}
function clearAllKkNewStores() { gmsClear('kkNewStoresMultiSelect'); }

async function submitCreateKkPeriod() {
  const tenKy = (document.getElementById('kkNewTenKy')?.value || '').trim();
  const thoiGianBatDau = document.getElementById('kkNewBatDau')?.value || '';
  const thoiGianKetThuc = document.getElementById('kkNewKetThuc')?.value || '';
  if (!tenKy) { alert('Vui lòng nhập tên kỳ'); return; }
  // Chế độ Sửa (editingKkPeriodId != null, MỚI 12/2026) — CHỈ gọi PATCH đổi Tên Kỳ/Thời Gian, không đụng
  // tới dept/loaiKy/ô chọn siêu thị (đã ẩn ở setKkPeriodFormEditMode(true)). Server
  // (editSessionMetaBatch(), lib/stocktakeEngine.js) tự áp dụng LUÔN cho mọi kỳ "anh em" cùng batchId —
  // hiện rõ kết quả qua showKkPeriodSiblingsResult() CÙNG khuôn Kích Hoạt/Đóng Kỳ/Mở Lại/Xoá.
  if (editingKkPeriodId != null) {
    try {
      const res = await fetch(`/api/stocktake/sessions/${editingKkPeriodId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenKy, thoiGianBatDau, thoiGianKetThuc })
      });
      if (res.status === 401) return handleSessionExpired();
      const data = await res.json();
      if (!res.ok) { alert(data.error || 'Không sửa được kỳ kiểm kê'); return; }
      editingKkPeriodId = null;
      toggleKkPeriodCreateBox();
      await loadKkPeriodSessions();
      showKkPeriodSiblingsResult(data, 'sửa', 'Không sửa được');
    } catch (err) {
      alert('Lỗi kết nối — thử lại.');
    }
    return;
  }
  // loaiKyList (MỚI, 12/2026) — bình thường chỉ 1 phần tử (đúng loại đang chọn ở ô "Loại:"); khi tick
  // "Tạo đồng thời cả 2 loại" thì có CẢ 2 (GOM_MA + THONG_KE). Mỗi loại kỳ tạo ra 1 nhóm bản ghi HOÀN
  // TOÀN RIÊNG (batchId riêng, không lẫn giữa 2 loại — xem canCreate BothLoai note ở khai báo
  // kkNewCreateBoth) — chỉ loại ĐANG CHỌN ở ô "Loại:" giữ nguyên Tên Kỳ gõ tay, loại còn lại (do tick
  // thêm) tự thêm hậu tố " - <Nhãn Loại>" (theo yêu cầu người dùng, xác nhận dùng "tự thêm hậu tố" thay
  // vì 2 ô tên riêng) để không bị trùng tên giữa 2 kỳ.
  const loaiKyList = kkNewCreateBothLoaiKyList();
  const primaryLoaiKy = kkNewLoaiKySelected || 'GOM_MA';
  const tenKyFor = (loaiKy) => (loaiKy === primaryLoaiKy ? tenKy : `${tenKy} - ${KK_LOAI_KY_LABEL[loaiKy] || loaiKy}`);
  // admin: tạo cho NHIỀU/TẤT CẢ siêu thị đã chọn ở ô multi-select (12/2026, MỚI) — lần lượt gọi đúng
  // route POST /sessions hiện có cho TỪNG (siêu thị, loại kỳ) (không đổi API, chỉ gọi nhiều lần phía
  // client), để không phải thêm route bulk riêng + giữ nguyên validate/log mỗi lần tạo như khi tạo tay
  // từng cái.
  // batchId (MỚI, 12/2026, theo yêu cầu người dùng "tôi đã tạo kỳ kiểm kê cho tất cả siêu thị, tôi chỉ
  // cần ấn kích hoạt là nó kích hoạt vào tất cả siêu thị luôn") — 1 mã dùng CHUNG cho cả đợt tạo CÙNG 1
  // loại kỳ, để sau này bấm "▶ Kích Hoạt"/"🔒 Đóng Kỳ" ở BẤT KỲ siêu thị nào trong nhóm sẽ áp dụng LUÔN
  // cho cả nhóm (xem activateSessionBatch()/closeSessionBatch(), lib/stocktakeEngine.js). Sinh RIÊNG cho
  // TỪNG loại kỳ trong loaiKyList (KHÔNG dùng chung 1 batchId cho cả 2 loại) — nếu dùng chung, đóng kỳ
  // Kiểm Kê sẽ vô tình kéo theo đóng luôn kỳ Gom Mã "anh em" cùng batchId, trái với yêu cầu "hai kỳ vẫn
  // kết thúc riêng". Chỉ sinh khi thật sự tạo nhiều siêu thị cùng lúc cho ĐÚNG loại kỳ đó.
  if (currentUser.perms?.admin) {
    const depts = getMultiSelectValues('kkNewStoresMultiSelect');
    if (!depts.length) { alert('Vui lòng chọn ít nhất 1 siêu thị'); return; }
    let okCount = 0;
    const failures = [];
    for (const loaiKy of loaiKyList) {
      const batchId = depts.length > 1 ? `kk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${loaiKy}` : null;
      for (const dept of depts) {
        try {
          const res = await fetch('/api/stocktake/sessions', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dept, loaiKy, tenKy: tenKyFor(loaiKy), thoiGianBatDau, thoiGianKetThuc, batchId })
          });
          if (res.status === 401) return handleSessionExpired();
          const data = await res.json();
          if (res.ok) okCount++; else failures.push(`${dept} (${KK_LOAI_KY_LABEL[loaiKy] || loaiKy}): ${data.error || 'lỗi không rõ'}`);
        } catch (err) { failures.push(`${dept} (${KK_LOAI_KY_LABEL[loaiKy] || loaiKy}): lỗi kết nối`); }
      }
    }
    const total = depts.length * loaiKyList.length;
    if (okCount) toggleKkPeriodCreateBox();
    await loadKkPeriodSessions();
    if (failures.length) {
      alert(`Đã tạo ${okCount}/${total} kỳ thành công.\n\nKhông tạo được cho:\n${failures.join('\n')}`);
    } else if (total > 1) {
      alert(`Đã tạo ${okCount} kỳ${loaiKyList.length > 1 ? ` (${loaiKyList.map(l => KK_LOAI_KY_LABEL[l] || l).join(' + ')})` : ''} cho ${depts.length} siêu thị — bấm "▶ Kích Hoạt"/"🔒 Đóng Kỳ" ở BẤT KỲ siêu thị nào trong CÙNG 1 loại kỳ sẽ tự áp dụng luôn cho cả nhóm siêu thị đó của đúng loại kỳ đó (2 loại kỳ vẫn kích hoạt/đóng HOÀN TOÀN riêng nhau).`);
    }
    return;
  }
  try {
    let okCount = 0;
    const failures = [];
    for (const loaiKy of loaiKyList) {
      try {
        const res = await fetch('/api/stocktake/sessions', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dept: kkEffectiveDept(), loaiKy, tenKy: tenKyFor(loaiKy), thoiGianBatDau, thoiGianKetThuc })
        });
        if (res.status === 401) return handleSessionExpired();
        const data = await res.json();
        if (res.ok) okCount++; else failures.push(`${KK_LOAI_KY_LABEL[loaiKy] || loaiKy}: ${data.error || 'lỗi không rõ'}`);
      } catch (err) { failures.push(`${KK_LOAI_KY_LABEL[loaiKy] || loaiKy}: lỗi kết nối`); }
    }
    if (failures.length) { alert(`Đã tạo ${okCount}/${loaiKyList.length} kỳ thành công.\n\nKhông tạo được cho:\n${failures.join('\n')}`); }
    if (okCount) toggleKkPeriodCreateBox();
    await loadKkPeriodSessions();
  } catch (err) {
    alert('Lỗi kết nối — thử lại.');
  }
}

async function postKkPeriodAction(id, action) {
  try {
    const res = await fetch(`/api/stocktake/sessions/${Number(id)}/${action}`, { method: 'POST' });
    if (res.status === 401) return handleSessionExpired();
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Thao tác không thành công'); return; }
    await loadKkPeriodSessions();
    if (data.stockWarning) alert(`⚠️ ${data.stockWarning}.`);
    return data;
  } catch (err) {
    alert('Lỗi kết nối — thử lại.');
  }
}
// kkPeriodActionWithSiblings() — DÙNG CHUNG cho cả 3 thao tác Kích Hoạt/Đóng Kỳ/Mở Lại (MỚI, 12/2026,
// phản hồi TRỰC TIẾP người dùng: "tôi chốt không đóng kỳ riêng lẻ siêu thị mà đóng cả kỳ là đóng hết các
// st trong kỳ đó, ko có khái niệm đóng và mở từng siêu thị trong kỳ đó" — RÚT GỌN khỏi phương án ban đầu
// "🔒 Đóng Nhiều Siêu Thị" tự chọn tay, theo đúng xác nhận "để không phức tạp... chỉ cần đóng Kỳ tự động
// cả nhóm là đủ"). Cả 3 route (activate/close/reopen) server đều tự áp dụng LUÔN cho mọi kỳ "anh em" cùng
// batchId (xem activateSessionBatch()/closeSessionBatch()/reopenSessionBatch(), lib/stocktakeEngine.js)
// — bấm ở BẤT KỲ siêu thị nào trong 1 kỳ (tenKy/batchId) đều áp dụng cho CẢ NHÓM siêu thị đó, không còn
// khái niệm chọn riêng từng siêu thị. `data.siblings` liệt kê kết quả từng siêu thị anh em để báo cho
// người dùng biết đã áp dụng cả nhóm, không chỉ đúng 1 dòng vừa bấm.
// showKkPeriodSiblingsResult() — tách riêng khỏi kkPeriodActionWithSiblings() (MỚI, 12/2026, theo yêu cầu
// người dùng tiếp theo "Sửa, xóa, kích hoạt cho kỳ và ảnh hưởng all st thuộc kỳ đó") để dùng LẠI được cho
// Sửa (PATCH)/Xoá (DELETE) — 2 thao tác đó không gọi qua postKkPeriodAction() (fetch/method khác), nhưng
// response trả về CÙNG hình dạng `{item, siblings}` (editSessionMetaBatch/deleteDraftSessionBatch, xem
// lib/stocktakeEngine.js) nên hiện kết quả cùng 1 khuôn với Kích Hoạt/Đóng Kỳ/Mở Lại.
function showKkPeriodSiblingsResult(data, verbDaLam, verbKhongLamDuoc) {
  if (data && Array.isArray(data.siblings) && data.siblings.length) {
    const ok = data.siblings.filter(s => s.ok);
    const failed = data.siblings.filter(s => !s.ok);
    let msg = `Đã ${verbDaLam} thêm ${ok.length} siêu thị cùng kỳ: ${ok.map(s => s.dept).join(', ') || '(không có)'}.`;
    if (failed.length) msg += `\n\n${verbKhongLamDuoc}:\n${failed.map(s => `${s.dept}: ${s.error}`).join('\n')}`;
    alert(msg);
  }
}
async function kkPeriodActionWithSiblings(id, action, verbDaLam, verbKhongLamDuoc) {
  const data = await postKkPeriodAction(id, action);
  showKkPeriodSiblingsResult(data, verbDaLam, verbKhongLamDuoc);
}
function activateKkPeriod(id) {
  return kkPeriodActionWithSiblings(id, 'activate', 'kích hoạt', 'Không kích hoạt được');
}
function closeKkPeriod(id) {
  if (!confirm('Đóng kỳ này? CẢ NHÓM siêu thị cùng kỳ (nếu tạo chung đợt) sẽ đóng theo luôn — mọi thao tác kiểm kê đều dừng (Xem Báo Cáo vẫn dùng được bình thường), chỉ Admin mới mở lại được.')) return;
  return kkPeriodActionWithSiblings(id, 'close', 'đóng', 'Không đóng được');
}
function reopenKkPeriod(id) {
  if (!confirm('Mở lại kỳ đã chốt này? CẢ NHÓM siêu thị cùng kỳ (nếu tạo chung đợt) sẽ mở lại theo luôn.')) return;
  return kkPeriodActionWithSiblings(id, 'reopen', 'mở lại', 'Không mở lại được');
}

function setVanHanhShelfSubTab(tab) {
  // Đồng bộ ngầm bảng giá offline (💲 Kiểm Tra Giá, 12/2026) — kích hoạt NGAY khi vào bất kỳ sub-tab nào
  // của "📋 Kiểm Soát Hàng Hóa" (không chỉ riêng PRICECHECK — theo đúng yêu cầu người dùng "vào phần kiểm
  // soát này, vào phần kiểm tra giá này" đều tự đồng bộ), hoàn toàn ÂM THẦM (không hộp thoại, không chặn
  // vẽ giao diện — fire-and-forget). Chỉ cho người CÓ quyền tra giá (canCreateShelfRecordClient, cùng
  // quyền PRICECHECK) — người chỉ có quyền LOCATIONS/THRESHOLD không cần bảng giá này.
  if (canCreateShelfRecordClient(currentUser)) {
    (async () => { await ensureShelfOfflineReady(); await syncShelfPriceCatalogSilently(); })();
  }
  const tabs = [
    ['RECORD', 'vanHanhShelfRecordWrap', 'btnVhShelfSubRecord', () => true],
    ['LOCATIONS', 'vanHanhShelfLocationsWrap', 'btnVhShelfSubLocations', canManageShelfLocationsClient],
    ['EXPIRY', 'vanHanhShelfExpiryWrap', 'btnVhShelfSubExpiry', () => true],
    ['THRESHOLD', 'vanHanhShelfThresholdWrap', 'btnVhShelfSubThreshold', canManageShelfLocationsClient],
    // "📊 Đối Chiếu" (bổ sung sau khi có tài liệu API Tồn Kho BRGMART v1.1, 11/2026) — mở cho MỌI người
    // có quyền vào tab (vanHanhShelfTab, đã gác ở setVanHanhSubTab() cấp cha), KHÔNG cần quyền riêng
    // (chỉ XEM, không sửa gì) — xem canManageShelfLocationsClient() dùng cho LOCATIONS/THRESHOLD khác hẳn
    // vì 2 tab đó CÓ form ghi.
    ['RECON', 'vanHanhShelfReconWrap', 'btnVhShelfSubRecon', () => true],
    // "📑 Báo Cáo" (MỚI, 11/2026) — cùng điều kiện mở như RECON (chỉ xem, mọi người có quyền vào tab).
    ['REPORT', 'vanHanhShelfReportWrap', 'btnVhShelfSubReport', () => true],
    // "💲 Kiểm Tra Giá" (MỚI, 11/2026, theo yêu cầu người dùng) — CÙNG quyền với "📷 Ghi Nhận"
    // (shelfRecordCreate/admin, canCreateShelfRecordClient) vì đây cũng là thao tác tra cứu hằng ngày của
    // nhân viên quét hàng, không phải hành động quản lý như LOCATIONS/THRESHOLD.
    ['PRICECHECK', 'vanHanhShelfPriceCheckWrap', 'btnVhShelfSubPriceCheck', canCreateShelfRecordClient]
  ];
  const found = tabs.find(([key]) => key === tab);
  const stillAllowed = found && found[3](currentUser);
  if (!stillAllowed) {
    // Cùng khuôn setOperationStoreSubTab()/setVanHanhSubTab() — không còn sibling nào được phép thì
    // dừng hẳn (null), không tự ý giữ nguyên tab cũ.
    const fallback = tabs.find(([, , , allowFn]) => allowFn(currentUser));
    tab = fallback ? fallback[0] : null;
  }
  activeVanHanhShelfSubTab = tab;
  shelfSalesLoadSeq++;
  setShelfSalesStatus(true, ''); // tab nào có số bán sẽ tự ghi lại sau khi tải xong
  tabs.forEach(([key, wrapId, btnId, allowFn]) => {
    const isActive = key === tab;
    document.getElementById(wrapId).classList.toggle('hidden', !isActive);
    const btn = document.getElementById(btnId);
    const visible = allowFn(currentUser);
    btn.className = `px-3 py-1 rounded text-xs font-bold ${isActive ? 'bg-cyan-700 text-white' : 'bg-gray-200 text-gray-700'}` + (visible ? '' : ' hidden');
  });
  if (!tab) return;
  if (tab === 'RECORD') {
    // Phần E (offline-first): nạp/đồng bộ cache IndexedDB TRƯỚC khi vẽ picker/danh sách — populateShelfLocationPicker()/
    // renderShelfRecordRecentList() đọc đồng bộ 2 biến shelfOfflineLocationsCache/shelfOfflinePendingCache nên phải
    // await xong ensureShelfOfflineReady() rồi mới gọi (IIFE async để không phải đổi setVanHanhShelfSubTab() thành async).
    (async () => {
      await ensureShelfOfflineReady();
      await cacheShelfLocationsOffline();
      populateShelfLocationPicker();
      await loadShelfSalesQuantityForToday();
      renderShelfRecordRecentList();
      trySyncPendingShelfRecords();
    })();
    renderDynamicInputsForModule('SHELF_RECORD', 'dynamicFieldsContainer_SHELF_RECORD');
    loadShelfSystemInventoryForRecordPicker();
  } else if (tab === 'LOCATIONS') {
    editingShelfLocationId = null;
    renderShelfLocationsList();
  } else if (tab === 'EXPIRY') {
    editingShelfRecordId = null;
    (async () => {
      await loadShelfSalesQuantityForToday();
      await ensureShelfSystemInventoryForExpiry();
      renderShelfExpiryGroups();
    })();
  } else if (tab === 'THRESHOLD') {
    editingShelfStockThresholdId = null;
    populateShelfThresholdExtraRecipientsPicker('stExtraRecipientsPicker', []);
    (async () => { await loadShelfSalesQuantityForToday(); renderShelfStockThresholdsList(); })();
  } else if (tab === 'RECON') {
    loadShelfSalesQuantityForToday().then(renderShelfReconciliationTableFromCache);
    loadShelfReconciliation();
    renderShelfReconExtraRecipientsSection();
  } else if (tab === 'REPORT') {
    loadShelfReportTab();
  } else if (tab === 'PRICECHECK') {
    resetPriceCheck();
    // Nạp Tồn Kho Hệ Thống CÙNG cache dùng ở "📷 Ghi Nhận" (11/2026, phục vụ gõ tay 6 số cuối — xem
    // matchShelfSystemInventoryBySuffix()/submitPriceCheck()) — KHÔNG phục vụ tra giá (vẫn gọi API đối
    // tác trực tiếp như cũ, không đổi), chỉ dùng để nhận diện đúng mã hàng từ 6 số cuối gõ tay TRƯỚC khi
    // gọi API. Gọi lại hàm có sẵn của "Ghi Nhận" — vô hại khi gọi từ tab khác (chỉ nạp shelfSystemInventoryCache,
    // không còn đụng DOM nào thuộc riêng #vanHanhShelfRecordWrap từ 12/2026).
    loadShelfSystemInventoryForRecordPicker();
  }
}

// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng kèm ảnh: "đổi siêu thị vẫn còn thấy thông tin siêu thị cũ") —
// 4 tab thao tác hằng ngày (Ghi Nhận/Quầy Kệ/Hạn Sử Dụng/Ngưỡng Tồn) PHẢI chỉ thấy đúng siêu thị đang
// đứng (currentUser.dept). DB.shelfLocations/shelfRecords/shelfStockThresholds có thể chứa NHIỀU siêu
// thị cùng lúc nếu tài khoản có thêm quyền shelfReportView (nhiều siêu thị) hoặc admin — server CỐ Ý gửi
// về nhiều siêu thị như vậy để phục vụ 2 tab "📊 Đối Chiếu"/"📑 Báo Cáo" (filterShelfRecordsForUser(),
// lib/recordViewScope.js) — 4 tab thao tác còn lại trước đây lấy thẳng DB.* không lọc lại, vô tình lộ
// hết dữ liệu nhiều siêu thị ra, dù tiêu đề vẫn ghi đúng tên 1 siêu thị. Khớp đúng nguyên tắc server ĐÃ
// áp dụng cho GHI (applyShelfLocationEdit()/applyShelfStockThresholdEdit(), lib/shelfStockEdit.js:
// non-admin chỉ sửa được đúng item.dept === user.dept) — đây là lọc HIỂN THỊ phía client cho khớp, không
// thay đổi gì phía server. KHÔNG áp dụng cho "📊 Đối Chiếu"/"📑 Báo Cáo" (2 tab đó CỐ Ý cho xem nhiều
// siêu thị theo quyền, đã tự lọc/gắn nhãn riêng — xem loadShelfReconciliation()/loadShelfReportTab()).
function shelfItemsForOwnStore(arr) {
  return (arr || []).filter(x => x && x.dept === getEffectiveShelfDept());
}
// sdd* picker (xem CLAUDE.md "Ô tìm-kiếm-gõ-chọn") — CHỈ chọn từ DB.shelfLocations ĐÃ khai báo (không
// ghi tay tên quầy mới ở màn Ghi Nhận), để báo cáo tiến độ kiểm hằng ngày (pha sau) đếm đúng trên tổng
// số quầy cố định. Offline-first (Phần E, 11/2026): khi KHÔNG có DB.shelfLocations trong tay (mở lại
// app lúc mất mạng, trước khi tải được dữ liệu online) thì lấy bản đã cache trong IndexedDB (xem
// shelfOfflineGetCachedLocations() bên dưới) — vẫn chỉ chọn được quầy ĐÃ khai báo, không gõ tay được.
// shelfItemsForOwnStore() áp dụng CẢ 2 nhánh (online lẫn offline cache) — cache offline cũng có thể dính
// nhiều siêu thị (cacheShelfLocationsOffline() cache nguyên DB.shelfLocations lúc còn online).
function effectiveShelfLocations() {
  return shelfItemsForOwnStore((DB.shelfLocations && DB.shelfLocations.length) ? DB.shelfLocations : (shelfOfflineLocationsCache || []));
}
function populateShelfLocationPicker() {
  sddSetOptions('vhShelfLocationDropdown', effectiveShelfLocations()
    .filter(s => s.active !== false)
    .map(s => ({ value: `${s.code} — ${s.name}`, label: `${s.code} — ${s.name}` })));
}
function resolveShelfLocationInput() {
  const text = document.getElementById('srShelfLocationInput').value.trim();
  const match = effectiveShelfLocations().find(s => s.active !== false && `${s.code} — ${s.name}` === text);
  document.getElementById('srShelfLocationId').value = match ? match.id : '';
}

// ===== "🔎 Chọn Từ Tồn Kho Hệ Thống" + "📊 Đối Chiếu Kệ & Tồn Kho" (bổ sung sau khi có tài liệu API Tồn
// Kho BRGMART v1.1, 11/2026, xem lib/inventoryApiClient.js/jobs/inventorySync.js). "maHang" (mã 10 số
// nội bộ BRGMART) là khoá Đối Chiếu — "maVach" (mã vạch thật EAN-13, API bổ sung ở bản 1.3) là field
// ĐỘC LẬP, chỉ để tham chiếu/hiển thị, KHÔNG dùng để đối chiếu (đối chiếu luôn theo maHang).
//
// THIẾT KẾ LẠI (11/2026, theo yêu cầu người dùng — mã vạch in trên sản phẩm có lúc mờ/quét sai/không có
// trong hệ thống nguồn): form Ghi Nhận có 2 Ô RIÊNG, CẢ 2 SỬA TAY ĐỘC LẬP được (không khoá sau khi tự
// điền) — "Mã Vạch" (#srSku) và "Mã Hàng (nội bộ)" (#srMaHang):
//   - Camera quét / gõ tay vào ô Mã Vạch -> LUÔN điền vào #srSku (dù khớp tồn kho hệ thống hay không,
//     lưu lại để tham chiếu sau này) -> thử so khớp với maVach trong shelfSystemInventoryCache, khớp
//     được thì TỰ điền thêm #srMaHang + Tên Sản Phẩm (xem matchShelfSystemInventoryByMaVach()).
//   - KHÔNG khớp (mã vạch mờ/sai/mặt hàng chưa khai mã vạch trong hệ thống nguồn): #srMaHang để trống,
//     nhân viên tự bấm picker "🔎 Chọn Từ Tồn Kho Hệ Thống" để tìm theo tên/mã hàng và TỰ gõ/chọn đúng
//     Mã Hàng bằng tay — đây chính là đường dự phòng khi mã vạch không dùng được.
//   - Chọn qua picker -> điền CẢ 2 ô (Mã Hàng chắc chắn có; Mã Vạch theo đúng dòng đã chọn, để trống nếu
//     dòng đó maVach null).
// Kết quả: shelfRecords.maHang CÓ GIÁ TRỊ dù gõ tay/picker/camera-tự-khớp (Đối Chiếu chỉ cần maHang
// không rỗng, không quan tâm nguồn gốc) — khác hẳn thiết kế CŨ trước 11/2026 (chỉ gán được qua picker). =====
let shelfSystemInventoryCache = [];

// ===== "Số Lượng Bán" (12/2026, theo yêu cầu người dùng — API BRGMART "san-luong-ban-sku", xem
// routes/shelfStock.js GET /sales-quantity) — dùng cho CẢ "📷 Ghi Nhận"/"📅 Hạn Sử Dụng"/"🔔 Ngưỡng Tồn"
// (số liệu HÔM NAY, đúng siêu thị mình, cache dưới đây) LẪN "📑 Báo Cáo" (cache RIÊNG, nhiều siêu thị +
// khoảng ngày tuỳ chọn — xem shelfReportSalesQuantityCache/shelfReportSysStockFor() khu vực gần cuối
// file). shelfSalesQuantityCache = {byMaHang: {maHang: soLuongBan}, ngay, fetchedAt} hoặc null (chưa tải
// được lần nào — mọi nơi đọc cache này phải tự chịu null, hiện "—" thay vì giả định luôn có dữ liệu). =====
let shelfSalesQuantityCache = null;
// Quy ước hiển thị: có dữ liệu bán của siêu thị mà không thấy mã hàng = chưa bán = 0; không có dữ liệu = "—".
function shelfSoldQtyOrNull(byMaHang, maHang) {
  if (!byMaHang || !maHang) return null;
  return byMaHang[maHang] === undefined ? 0 : byMaHang[maHang];
}
// Dòng trạng thái số bán dưới thanh tab: cập nhật lúc nào, hoặc vì sao chưa có.
function setShelfSalesStatus(ok, text) {
  const el = document.getElementById('shelfSalesStatus');
  if (!el) return;
  el.textContent = text ? `${ok ? '🛒' : '⚠️'} ${text}` : '';
  el.className = `text-xs ${ok ? 'text-gray-600' : 'text-amber-700 font-semibold'}`;
}
function shelfSalesTimeLabel(iso) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function shelfSalesUpdatedText(body) {
  return `Số bán hôm nay cập nhật lúc ${shelfSalesTimeLabel(body.fetchedAt)}, có thể chưa đủ vì BRGMART còn cập nhật trong ngày.${body.note ? ' ' + body.note : ''}`;
}
// ===== Số bán các ngày ĐÃ QUA (v32.93, GET /sales-quantity/history): Còn Lại = số đã đếm − bán từ lúc đếm đến nay. Máy chủ
// tính phần tới hết hôm qua (prior), màn hình trừ tiếp phần hôm nay. Không tải được thì chỉ trừ hôm nay, như trước. =====
const SHELF_RECOUNT_AFTER_DAYS = 30;
let shelfOwnHistoryCache = null;    // siêu thị đang thao tác: { dept, day, at, data }
let shelfReportHistoryCache = null; // "📑 Báo Cáo": { day, data }
function shelfCountedAt(r) { return r.countedAt || r.lastScannedAt || r.createdAt; }
async function fetchShelfSalesHistory(own) {
  try {
    const opts = { signal: AbortSignal.timeout(own ? 8000 : 60000) }; // số phụ trợ, không bắt màn hình chờ lâu
    const res = own ? await shelfFetch('/api/shelf-stock/sales-quantity/history?own=1', opts) : await fetch('/api/shelf-stock/sales-quantity/history', opts);
    if (!res.ok) return null;
    const body = await res.json();
    return body && body.ready ? body : null;
  } catch (err) { return null; }
}
async function loadShelfOwnHistory(dept) {
  const day = toShelfIsoDateOnly(new Date());
  const c = shelfOwnHistoryCache;
  if (c && c.dept === dept && c.day === day && Date.now() - c.at < 10 * 60 * 1000) return;
  const data = await fetchShelfSalesHistory(true);
  if (dept !== getEffectiveShelfDept()) return; // đã đổi siêu thị trong lúc tải
  if (data || !c || c.dept !== dept || c.day !== day) shelfOwnHistoryCache = data ? { dept, day, at: Date.now(), data } : null;
}
// Map(id → đã bán các ngày trước). Dòng vừa đếm lại sau khi tải thì bỏ số cũ của dòng đó.
function shelfPriorSold(cache, dept, records) {
  const d = cache && cache.day === toShelfIsoDateOnly(new Date()) && (!cache.dept || cache.dept === dept) && cache.data.byDept[dept];
  if (!d) return null;
  const out = new Map();
  (records || DB.shelfRecords || []).forEach(r => {
    const p = r.dept === dept && d.prior[r.id];
    if (p && p.at === shelfCountedAt(r)) out.set(r.id, p.q);
  });
  return out;
}
// "⚠️ Cần đếm lại": ước tính đã bán hết mà tồn kho hệ thống còn (hoặc không biết), hoặc đếm đã quá lâu.
function shelfNeedsRecount(r, remaining, sysStock) {
  if (!(Number(r.quantity) > 0)) return false;
  if (remaining !== null && remaining !== undefined && remaining <= 0 && !(sysStock !== null && Number(sysStock) <= 0)) return true;
  const raw = shelfCountedAt(r);
  const at = raw && (parseVNDateTime(raw) || new Date(raw));
  return !!at && !isNaN(at.getTime()) && Date.now() - at.getTime() > SHELF_RECOUNT_AFTER_DAYS * 86400000;
}
// Mỗi lần đổi tab/siêu thị là 1 lượt mới; phản hồi về muộn của lượt cũ bị bỏ để không đè số của siêu thị khác.
let shelfSalesLoadSeq = 0;
// silent (tự cập nhật ngầm): máy chủ/mạng lỗi thoáng qua thì giữ số đã lấy trong ngày, không xoá về "—".
async function loadShelfSalesQuantityForToday(silent) {
  const dept = getEffectiveShelfDept();
  const seq = ++shelfSalesLoadSeq;
  const keepOld = () => silent && shelfSalesQuantityCache && shelfSalesQuantityCache.dept === dept && shelfSalesQuantityCache.day === toShelfIsoDateOnly(new Date());
  try {
    const [res] = await Promise.all([shelfFetch('/api/shelf-stock/sales-quantity'), loadShelfOwnHistory(dept)]);
    if (seq !== shelfSalesLoadSeq) return;
    if (res.status === 401) return handleSessionExpired();
    if (res.status >= 500 && keepOld()) return;
    if (!res.ok) { // 503 (chưa cấu hình)/404 (chưa có Mã Điểm hoặc chưa có số hôm nay) — giữ null, cột hiện "—"
      shelfSalesQuantityCache = null;
      setShelfSalesStatus(false, (await res.json().catch(() => ({}))).error || 'Chưa lấy được số bán hôm nay.');
      return;
    }
    const body = await res.json();
    if (seq !== shelfSalesLoadSeq) return;
    shelfSalesQuantityCache = { ...body, dept, day: toShelfIsoDateOnly(new Date()) };
    setShelfSalesStatus(true, shelfSalesUpdatedText(shelfSalesQuantityCache));
  } catch (err) {
    // Mất mạng thật — KHÔNG có dự phòng offline riêng cho tính năng phụ trợ này (khác hẳn
    // shelfSystemInventoryCache đã có IndexedDB) — để null, cột hiện "—" tới khi tải lại thành công.
    if (seq !== shelfSalesLoadSeq || keepOld()) return;
    shelfSalesQuantityCache = null;
    setShelfSalesStatus(false, 'Mất kết nối, chưa lấy được số bán hôm nay.');
  }
}
// computeShelfSalesAllocationByRecordId(dept) — PHÂN BỔ "Số Lượng Bán HÔM NAY" (đối tác chỉ trả theo
// MÃ HÀNG, không theo từng lô/hạn sử dụng riêng) vào ĐÚNG từng lô (shelfRecords). Dùng CHUNG DSU "CÙNG
// sản phẩm" (chia sẻ maHang HOẶC maVach, bắc cầu) y hệt shelfExpiryComputedItems() — tránh lặp lại đúng
// lỗi thật đã xảy ra ở đó (1 lô quét camera và 1 lô gõ tay của CÙNG 1 sản phẩm bị tách nhóm nếu chỉ so
// khớp CHÍNH XÁC 1 cặp field).
// THỨ TỰ PHÂN BỔ (12/2026, theo yêu cầu người dùng): ƯU TIÊN trừ vào lô GHI NHẬN/CẬP NHẬT HÔM NAY trước
// (lô vừa đếm lại hôm nay phản ánh đúng số thật gần nhất, đáng tin hơn lô "quá khứ" có thể đã âm thầm
// bán hết từ nhiều ngày trước mà chưa ai cập nhật lại Số Lượng) — nếu Số Lượng của lô hôm nay nhỏ hơn
// tổng bán, phần DƯ mới "tràn" sang lô quá khứ; nếu hôm nay KHÔNG có lô nào mới, trừ thẳng vào lô quá
// khứ như bình thường. TRONG CÙNG 1 nhóm (hôm nay hoặc quá khứ), vẫn giữ nguyên FEFO (First-Expired-
// First-Out — lô hết hạn SỚM NHẤT trong nhóm bị trừ trước). GIẢ ĐỊNH CẦN LƯU Ý (đã nêu rõ với người dùng
// lúc demo FEFO ban đầu, coi là mặc định khi chưa có phản hồi khác): nếu nghiệp vụ kho thực tế trong
// CÙNG 1 nhóm KHÔNG bán theo FEFO (VD bán theo lô nhập trước — FIFO ngày nhập, không theo hạn sử dụng),
// cần đổi lại tiêu chí sắp xếp phụ `sortedLots` bên dưới.
// Trả về Map(record.id -> {soldToday, remainingToday}) — record không có maHang, hoặc maHang đó chưa có
// trong shelfSalesQuantityCache (chưa đồng bộ được), KHÔNG có entry trong Map (nơi gọi tự hiện "—").
// salesByMaHang (12/2026, mở rộng để dùng CHUNG cho cả "Bán Hôm Nay" LẪN "Tổng Bán" — xem
// fetchShelfSalesQuantityForOwnDeptRange() ngay dưới) — {maHang: soLuongBan}, THAM SỐ thay vì luôn đọc
// shelfSalesQuantityCache cố định như trước. Gọi với shelfSalesQuantityCache.byMaHang (hôm nay) hoặc
// với cache "Tổng Bán" (theo khoảng ngày người dùng chọn, mặc định = hôm nay nếu chưa chọn) tuỳ nơi gọi.
// prior: xem shelfPriorSold() — chỉ dùng khi trừ số bán hôm nay. records: mặc định các dòng của siêu thị đang thao tác.
function computeShelfSalesAllocationByRecordId(dept, salesByMaHang, since, prior, records) {
  const result = new Map();
  if (!salesByMaHang) return result;
  const items = (records || shelfItemsForOwnStore(DB.shelfRecords))
    .filter(r => r.dept === dept && (Number(r.quantity) > 0 || shelfSoldOutQtySince(r, since) > 0));
  for (const g of groupShelfRecordsBySameProduct(items)) {
    if (!g.maHang) continue;
    // Nhiều mã hàng chung 1 mã vạch: mỗi mã chỉ trừ vào các dòng ghi đúng mã đó.
    const codes = [...new Set(g.records.map(r => r.maHang).filter(Boolean))];
    for (const code of codes) {
      // Khác bản server (bỏ qua mã không có số): ở đây coi là 0 để HIỂN THỊ, không ghi dữ liệu.
      // Nhóm có nhiều mã hàng chung mã vạch mà số bán nằm ở mã khác: không chắc thì để "—", không hiện 0.
      if (salesByMaHang[code] === undefined && codes.some(c => salesByMaHang[c] !== undefined)) continue;
      // soLuongBan có thể ÂM (trả hàng ròng trong ngày, tài liệu đối tác xác nhận) — clamp về 0, không
      // "cộng ngược" làm Số Lượng Còn Lại hiện CAO HƠN số đã ghi nhận (gây hiểu lầm).
      const lots = sortShelfLotsForSales(codes.length === 1 ? g.records : g.records.filter(r => r.maHang === code));
      allocateShelfLots(lots, Math.max(0, Number(shelfSoldQtyOrNull(salesByMaHang, code)) || 0), since, prior).forEach((v, id) => result.set(id, v));
    }
  }
  return result;
}
// Chia số bán của 1 mã vào các dòng (đã xếp đúng thứ tự trừ). Số bán cộng dồn trong ngày được cắt thành từng ĐOẠN tại các
// mốc đếm (qtyNewBase: lúc dòng được ghi nhận, qtyCountBase: lúc đếm gần nhất), mỗi đoạn chỉ chia MỘT lần:
// 1. Trước hết cho phần bán đã nằm trong các lần đếm (qtyDropSum/soldOutQty): dòng đó nhận, không trừ vào số vừa đếm.
//    Nhận trong khoảng [ghi nhận, lần đếm] trước; còn thiếu thì lấy tiếp ở đoạn sau, vì số BRGMART về trễ hơn lúc đếm.
// 2. Còn lại trừ lần lượt vào các dòng đã đếm xong trước đoạn đó. Dòng cũ chưa đếm lại thì tính từ đầu ngày.
// since: xem khoảng ngày thì số bán không còn là của riêng hôm nay, không dùng được các mốc trên: chia như chưa có mốc.
// HAI BẢN PHẢI GIỐNG NHAU: allocateShelfLots() ở lib/shelfSalesAllocation.js.
// prior: phần đã bán các ngày trước, trừ khỏi số lượng trước khi chia số bán hôm nay.
function allocateShelfLots(lots, sold, since, prior) {
  const round = (n) => Math.round(n * 1000) / 1000;
  const today = toShelfIsoDateOnly(new Date());
  if (since === today) since = undefined; // khoảng "hôm nay → hôm nay" chính là Bán Hôm Nay
  // Dòng bán hết hôm nay: phần số lượng vừa hết vẫn chia như hàng còn trên kệ, xem trackShelfRecount().
  const goneStock = (lot) => (Number(lot.quantity) > 0 ? 0 : Math.min(shelfSoldOutQtySince(lot, since), Number(!since && lot.soldOutStock) || 0));
  const counted = lots.map(lot => {
    const active = Number(lot.quantity) > 0;
    if (!active) return Math.max(0, shelfSoldOutQtySince(lot, since) - goneStock(lot));
    return /^\d{4}-/.test(lot.qtyDropDay || '') && lot.qtyDropDay >= (since || today) ? Math.max(0, Number(lot.qtyDropSum) || 0) : 0;
  });
  const claims = lots.map((lot, i) => {
    const tracked = !since && lot.qtyDropDay === today;
    return { i, qty: counted[i], from: (tracked && lot.qtyNewBase) || 0, to: tracked && lot.qtyCountBase !== undefined ? lot.qtyCountBase : 0 };
  });
  const soldOf = lots.map(() => 0);
  const stock = lots.map(lot => Math.max(0, round((Math.max(0, Number(lot.quantity) || 0) || goneStock(lot)) - ((prior && prior.get(lot.id)) || 0))));
  const marks = [...new Set([0, ...claims.flatMap(c => [c.from, c.to])])].filter(m => m < sold).sort((a, b) => a - b);
  marks.forEach((start, k) => {
    let left = round((marks[k + 1] ?? sold) - start);
    const inWindow = claims.filter(c => c.from <= start && c.to > start).sort((a, b) => a.to - b.to);
    const late = claims.filter(c => c.from <= start && c.to <= start);
    for (const c of [...inWindow, ...late]) {
      const take = Math.min(c.qty, left);
      c.qty = round(c.qty - take); left = round(left - take); soldOf[c.i] = round(soldOf[c.i] + take);
    }
    for (const c of late) {
      const take = Math.min(stock[c.i], left);
      stock[c.i] = round(stock[c.i] - take); left = round(left - take); soldOf[c.i] = round(soldOf[c.i] + take);
    }
  });
  return new Map(lots.map((lot, i) => [lot.id, { soldToday: soldOf[i], remainingToday: Number(lot.quantity) > 0 ? stock[i] : 0 }]));
}
// Số lượng dòng này đang có lúc bị đánh dấu bán hết, nếu bán hết từ ngày `since` (yyyy-mm-dd, mặc định
// hôm nay) trở đi. Phần đó của số bán đã trừ vào dòng này rồi, không được trừ lại vào dòng kế tiếp.
function shelfSoldOutQtySince(r, since) {
  if (Number(r.quantity) > 0 || !r.soldOutAt) return 0;
  const d = parseVNDateTime(r.soldOutAt) || new Date(r.soldOutAt);
  if (isNaN(d.getTime()) || toShelfIsoDateOnly(d) < (since || toShelfIsoDateOnly(new Date()))) return 0;
  return Math.max(0, Number(r.soldOutQty) || 0);
}
// Gom các dòng CÙNG sản phẩm (chung maHang HOẶC maVach, bắc cầu). Trả về [{ records, maHang đại diện }].
function groupShelfRecordsBySameProduct(items) {
  const dsuParent = new Map();
  const dsuFind = (x) => { while (dsuParent.get(x) !== x) { dsuParent.set(x, dsuParent.get(dsuParent.get(x))); x = dsuParent.get(x); } return x; };
  const dsuUnion = (a, b) => { const ra = dsuFind(a), rb = dsuFind(b); if (ra !== rb) dsuParent.set(ra, rb); };
  const dsuEnsure = (x) => { if (!dsuParent.has(x)) dsuParent.set(x, x); };
  const recordNodeKey = (r) => `R:${r.id}`;
  items.forEach(r => {
    const rk = recordNodeKey(r);
    dsuEnsure(rk);
    if (r.maHang) { const hk = `H:${r.maHang}`; dsuEnsure(hk); dsuUnion(rk, hk); }
    if (r.maVach) { const vk = `V:${r.maVach}`; dsuEnsure(vk); dsuUnion(rk, vk); }
  });
  const groups = new Map(); // root -> { records: [...], maHang: '<đại diện>' }
  items.forEach(r => {
    const root = dsuFind(recordNodeKey(r));
    if (!groups.has(root)) groups.set(root, { records: [], maHang: '' });
    const g = groups.get(root);
    g.records.push(r);
    if (!g.maHang && r.maHang) g.maHang = r.maHang;
  });
  return [...groups.values()];
}
// Thứ tự trừ số bán: dòng đã bán hết trong kỳ → dòng ghi nhận/cập nhật HÔM NAY → dòng cũ; trong mỗi nhóm
// hết hạn sớm nhất trước, không có hạn xếp sau cùng (tiebreak createdAt cho ổn định).
function sortShelfLotsForSales(records) {
  return [...records].sort((a, b) => {
    // Dòng do job tự đánh dấu bán hết giữ nguyên thứ tự lúc còn hàng (soldOutSince).
    const aActive = Number(a.quantity) > 0 || a.soldOutSince ? 1 : 0;
    const bActive = Number(b.quantity) > 0 || b.soldOutSince ? 1 : 0;
    if (aActive !== bActive) return aActive - bActive;
    const aToday = isShelfRecordCreatedToday(a.soldOutSince || a.lastScannedAt || a.createdAt) ? 0 : 1;
    const bToday = isShelfRecordCreatedToday(b.soldOutSince || b.lastScannedAt || b.createdAt) ? 0 : 1;
    if (aToday !== bToday) return aToday - bToday;
    if (!a.expiryDate && !b.expiryDate) return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    if (!a.expiryDate) return 1;
    if (!b.expiryDate) return -1;
    return new Date(a.expiryDate) - new Date(b.expiryDate);
  });
}
// Số bán chia về TỪNG DÒNG cho "📑 Báo Cáo" (v32.71): trừ hết dòng này mới sang dòng kế tiếp, cộng các
// dòng của 1 mã đúng bằng tổng BRGMART trả về. Phần bán vượt số ghi nhận dồn vào dòng cuối cùng còn hàng;
// mã không còn dòng nào có hàng thì ghi vào dòng cập nhật gần nhất; số âm (trả hàng) ghi vào dòng đầu.
// byDept: Map(dept -> Map(maHang -> số bán)). Trả về Map(recordId -> số bán); không có entry = chưa biết.
function computeShelfReportSalesByRecordId(byDept, since, priorOf) {
  const result = new Map();
  if (!byDept) return result;
  const recordsByDept = new Map();
  (DB.shelfRecords || []).forEach(r => {
    if (!byDept.has(r.dept)) return;
    if (!recordsByDept.has(r.dept)) recordsByDept.set(r.dept, []);
    recordsByDept.get(r.dept).push(r);
  });
  const updatedAt = (r) => { const raw = r.lastScannedAt || r.createdAt; const d = raw && (parseVNDateTime(raw) || new Date(raw)); return d && !isNaN(d.getTime()) ? d.getTime() : 0; };
  recordsByDept.forEach((records, dept) => {
    const sales = byDept.get(dept);
    const prior = priorOf && priorOf(dept, records);
    groupShelfRecordsBySameProduct(records).forEach(g => {
      const codes = [...new Set(g.records.map(r => r.maHang).filter(Boolean))];
      codes.forEach(code => {
        // Nhiều mã hàng chung 1 mã vạch: mỗi mã chỉ chia trong các dòng ghi đúng mã đó.
        const lots = codes.length === 1 ? g.records : g.records.filter(r => r.maHang === code);
        const sold = Number(sales.get(String(code)) ?? 0) || 0;
        lots.forEach(r => result.set(r.id, 0));
        if (!sold) return;
        const usable = sortShelfLotsForSales(lots.filter(r => Number(r.quantity) > 0 || shelfSoldOutQtySince(r, since) > 0));
        if (!usable.length) usable.push(lots.reduce((best, r) => (updatedAt(r) > updatedAt(best) ? r : best)));
        const round = (n) => Math.round(n * 1000) / 1000; // hàng cân: tránh 0.30000000000000004
        if (sold < 0) { result.set(usable[0].id, sold); return; }
        const parts = allocateShelfLots(usable, sold, since, prior);
        let given = 0;
        parts.forEach((v, id) => { result.set(id, v.soldToday); given += v.soldToday; });
        const last = usable[usable.length - 1].id;
        result.set(last, round(result.get(last) + sold - given)); // phần vượt số ghi nhận
      });
    });
  });
  return result;
}
// fetchShelfSalesQuantityForOwnDeptRange(dateFrom, dateTo) — "Tổng Bán" (12/2026, theo yêu cầu người
// dùng: "có chọn dải ngày, nếu ko chọn mặc định ngày hôm nay") — dùng CHUNG cho "📷 Ghi Nhận"/"⏰ Hạn
// Sử Dụng"/"📊 Đối Chiếu" (cả 3 tab này LUÔN chỉ xem ĐÚNG 1 siêu thị của effectiveUser — KHÁC "📑 Báo
// Cáo" có thể xem nhiều siêu thị cùng lúc, nên tab đó có hàm riêng loadShelfReportSalesQuantityToday()/
// loadShelfSalesQtyRange() ở khu vực Báo Cáo, không dùng chung hàm này). Gọi THẲNG/LIVE sang đối tác
// qua ĐÚNG route /sales-quantity/report-range đã dùng cho Báo Cáo (không có route riêng) — server tự
// chặn phạm vi siêu thị theo quyền thật, ở đây chỉ cần đọc ĐÚNG 1 dept của mình trong byDept trả về.
async function fetchShelfSalesQuantityForOwnDeptRange(dateFrom, dateTo) {
  const dept = getEffectiveShelfDept(); // chụp trước khi chờ: đổi siêu thị giữa chừng không được gắn nhầm số
  try {
    const res = await fetch(`/api/shelf-stock/sales-quantity/report-range?dateFrom=${encodeURIComponent(dateFrom)}&dateTo=${encodeURIComponent(dateTo)}&dept=${encodeURIComponent(dept)}`);
    if (res.status === 401) { handleSessionExpired(); return null; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { error: body.error || 'Lỗi tải Số Lượng Bán theo khoảng ngày.' };
    // Gắn ĐÚNG dept vào kết quả (12/2026, vá lỗi agent review độc lập phát hiện — "Tổng Bán" bị KẸT dữ
    // liệu CŨ của siêu thị khác sau khi đổi "📍 Chọn Siêu Thị Để Thao Tác": shelfRecordTotalSalesRange/
    // shelfExpiryTotalSalesRange/shelfReconTotalSalesRange là biến module-level, không tự biết dept đã
    // đổi) — mọi nơi ĐỌC lại 3 biến này PHẢI qua shelfTotalSalesRangeForCurrentDept() bên dưới, so khớp
    // field dept này với getEffectiveShelfDept() HIỆN TẠI, không khớp thì coi như chưa chọn khoảng ngày
    // (tự rơi về "hôm nay") — mirror ĐÚNG khuôn _shelfReconLastArgsDept đã có sẵn cho cache khác.
    return { byMaHang: (body.byDept && body.byDept[dept]) || null, dayCount: body.dayCount || 1, dateFrom, dateTo, dept };
  } catch (err) {
    return { error: 'Lỗi mạng khi tải Số Lượng Bán theo khoảng ngày.' };
  }
}
// shelfTotalSalesRangeForCurrentDept(range, headerId) — đọc "an toàn" 1 trong 3 biến range ở trên: chỉ
// trả về range nếu ĐÚNG dept hiện tại (getEffectiveShelfDept()), ngược lại coi như chưa chọn (null) VÀ
// tự đưa header về nhãn mặc định "(hôm nay)" (idempotent, vô hại nếu header đã đúng sẵn) — gọi hàm này ở
// MỌI nơi đọc range thay vì đọc thẳng biến, để tự "lành" ngay khi render lại dù người dùng đổi siêu thị
// bằng cách nào (không cần chặn thủ công ở từng nơi gọi onShelfStoreOverrideSearchChanged()).
function shelfTotalSalesRangeForCurrentDept(range, headerId) {
  if (range && range.dept === getEffectiveShelfDept()) return range;
  if (headerId) {
    const headerEl = document.getElementById(headerId);
    if (headerEl) headerEl.innerHTML = 'Tổng Bán<br><span class="font-normal text-[10px] text-gray-400">(hôm nay)</span>';
  }
  return null;
}
// Engine dùng CHUNG cho 3 panel "🔍 Xem Tổng Bán Theo Khoảng Ngày" (Ghi Nhận/Hạn Sử Dụng/Đối Chiếu) —
// mỗi tab vẫn cần HÀM TOÀN CỤC RIÊNG tên khác nhau (bắt buộc theo cơ chế data-op/cspDispatchOp —
// window[fnName], không dùng được closure ẩn danh), nhưng phần XỬ LÝ dùng chung qua các hàm này nhận
// tham số id — tránh lặp lại y hệt logic 3 lần.
function shelfTotalSalesPanelToggle(panelId, btnId) {
  const panel = document.getElementById(panelId);
  const btn = document.getElementById(btnId);
  if (!panel || !btn) return;
  const willShow = panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !willShow);
  btn.textContent = willShow ? '➖ Ẩn Bộ Chọn Khoảng Ngày' : '🔍 Xem Tổng Bán Theo Khoảng Ngày';
}
function shelfTotalSalesSetPreset(fromInputId, toInputId, days) {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (Number(days) - 1));
  const fromEl = document.getElementById(fromInputId);
  const toEl = document.getElementById(toInputId);
  if (fromEl) fromEl.value = toShelfIsoDateOnly(from);
  if (toEl) toEl.value = toShelfIsoDateOnly(to);
}
function shelfTotalSalesSetPresetThisMonth(fromInputId, toInputId) {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  const fromEl = document.getElementById(fromInputId);
  const toEl = document.getElementById(toInputId);
  if (fromEl) fromEl.value = toShelfIsoDateOnly(from);
  if (toEl) toEl.value = toShelfIsoDateOnly(now);
}
// shelfTotalSalesLoadRange(cfg) — cfg: {fromInputId, toInputId, statusId, headerId, setRange, rerender}.
// setRange(result|null) ghi vào ĐÚNG biến state của tab gọi (mỗi tab 1 biến module-level riêng, xem
// shelfRecordTotalSalesRange/shelfExpiryTotalSalesRange/shelfReconTotalSalesRange bên dưới).
// Lượt tải mới nhất của từng bảng: khoảng dài tải lâu, kết quả về trễ không được đè lên lựa chọn mới hơn.
const shelfTotalSalesSeq = {};
async function shelfTotalSalesLoadRange(cfg) {
  const dateFrom = document.getElementById(cfg.fromInputId)?.value || '';
  const dateTo = document.getElementById(cfg.toInputId)?.value || '';
  const statusEl = document.getElementById(cfg.statusId);
  if (!dateFrom || !dateTo) { if (statusEl) statusEl.textContent = '⚠️ Vui lòng chọn đủ Từ Ngày và Đến Ngày.'; return; }
  if (statusEl) statusEl.textContent = '⏳ Đang tải, khoảng ngày dài có thể mất vài phút...';
  const seq = shelfTotalSalesSeq[cfg.statusId] = (shelfTotalSalesSeq[cfg.statusId] || 0) + 1;
  const dept = getEffectiveShelfDept();
  const result = await fetchShelfSalesQuantityForOwnDeptRange(dateFrom, dateTo);
  if (!result) return; // 401 -> đã tự chuyển hướng đăng nhập lại
  if (seq !== shelfTotalSalesSeq[cfg.statusId]) return;
  if (dept !== getEffectiveShelfDept()) { if (statusEl) statusEl.textContent = 'Đã đổi siêu thị — bấm "Xem Tổng Bán" để tải số của siêu thị mới.'; return; }
  if (result.error) { if (statusEl) statusEl.textContent = `⛔ ${result.error}`; return; }
  cfg.setRange(result);
  const noDataText = result.byMaHang ? '' : ' BRGMART không có số bán của siêu thị này trong khoảng ngày đã chọn.';
  const headerEl = document.getElementById(cfg.headerId);
  if (headerEl) headerEl.innerHTML = `Tổng Bán<br><span class="font-normal text-[10px] text-gray-400">(${formatDateVN(dateFrom)} - ${formatDateVN(dateTo)})</span>`;
  if (statusEl) statusEl.textContent = `✅ Đang xem Tổng Bán từ ${formatDateVN(dateFrom)} đến ${formatDateVN(dateTo)} (${result.dayCount} ngày).${noDataText}`;
  cfg.rerender();
}
function shelfTotalSalesClearRange(cfg) {
  shelfTotalSalesSeq[cfg.statusId] = (shelfTotalSalesSeq[cfg.statusId] || 0) + 1;
  cfg.setRange(null);
  const headerEl = document.getElementById(cfg.headerId);
  if (headerEl) headerEl.innerHTML = 'Tổng Bán<br><span class="font-normal text-[10px] text-gray-400">(hôm nay)</span>';
  const statusEl = document.getElementById(cfg.statusId);
  if (statusEl) statusEl.textContent = '';
  const fromEl = document.getElementById(cfg.fromInputId);
  const toEl = document.getElementById(cfg.toInputId);
  if (fromEl) fromEl.value = '';
  if (toEl) toEl.value = '';
  cfg.rerender();
}

// ----- "📷 Ghi Nhận": Tổng Bán theo khoảng ngày (mặc định null = hôm nay, giống shelfSalesQuantityCache) -----
let shelfRecordTotalSalesRange = null;
function toggleShelfRecordTotalSalesPanel() { shelfTotalSalesPanelToggle('shelfRecordTotalSalesPanel', 'btnToggleShelfRecordTotalSales'); }
function setShelfRecordTotalSalesPreset(days) { shelfTotalSalesSetPreset('srRecordTotalSalesDateFrom', 'srRecordTotalSalesDateTo', days); }
function setShelfRecordTotalSalesPresetThisMonth() { shelfTotalSalesSetPresetThisMonth('srRecordTotalSalesDateFrom', 'srRecordTotalSalesDateTo'); }
function loadShelfRecordTotalSalesRange() {
  return shelfTotalSalesLoadRange({
    fromInputId: 'srRecordTotalSalesDateFrom', toInputId: 'srRecordTotalSalesDateTo',
    statusId: 'shelfRecordTotalSalesStatus', headerId: 'shelfRecordTotalSalesColHeader',
    setRange: (r) => { shelfRecordTotalSalesRange = r; }, rerender: renderShelfRecordRecentList
  });
}
function clearShelfRecordTotalSalesRange() {
  shelfTotalSalesClearRange({
    fromInputId: 'srRecordTotalSalesDateFrom', toInputId: 'srRecordTotalSalesDateTo',
    statusId: 'shelfRecordTotalSalesStatus', headerId: 'shelfRecordTotalSalesColHeader',
    setRange: (r) => { shelfRecordTotalSalesRange = r; }, rerender: renderShelfRecordRecentList
  });
}

// ----- "⏰ Hạn Sử Dụng": Tổng Bán theo khoảng ngày -----
let shelfExpiryTotalSalesRange = null;
function toggleShelfExpiryTotalSalesPanel() { shelfTotalSalesPanelToggle('shelfExpiryTotalSalesPanel', 'btnToggleShelfExpiryTotalSales'); }
function setShelfExpiryTotalSalesPreset(days) { shelfTotalSalesSetPreset('sefExpiryTotalSalesDateFrom', 'sefExpiryTotalSalesDateTo', days); }
function setShelfExpiryTotalSalesPresetThisMonth() { shelfTotalSalesSetPresetThisMonth('sefExpiryTotalSalesDateFrom', 'sefExpiryTotalSalesDateTo'); }
function loadShelfExpiryTotalSalesRange() {
  return shelfTotalSalesLoadRange({
    fromInputId: 'sefExpiryTotalSalesDateFrom', toInputId: 'sefExpiryTotalSalesDateTo',
    statusId: 'shelfExpiryTotalSalesStatus', headerId: 'shelfExpiryTotalSalesColHeader',
    setRange: (r) => { shelfExpiryTotalSalesRange = r; }, rerender: renderShelfExpiryGroups
  });
}
function clearShelfExpiryTotalSalesRange() {
  shelfTotalSalesClearRange({
    fromInputId: 'sefExpiryTotalSalesDateFrom', toInputId: 'sefExpiryTotalSalesDateTo',
    statusId: 'shelfExpiryTotalSalesStatus', headerId: 'shelfExpiryTotalSalesColHeader',
    setRange: (r) => { shelfExpiryTotalSalesRange = r; }, rerender: renderShelfExpiryGroups
  });
}

// ----- "📊 Đối Chiếu": Bán Hôm Nay (MỚI, chưa từng có ở tab này) + Tổng Bán theo khoảng ngày -----
let shelfReconTotalSalesRange = null;
function toggleShelfReconTotalSalesPanel() { shelfTotalSalesPanelToggle('shelfReconTotalSalesPanel', 'btnToggleShelfReconTotalSales'); }
function setShelfReconTotalSalesPreset(days) { shelfTotalSalesSetPreset('sconTotalSalesDateFrom', 'sconTotalSalesDateTo', days); }
function setShelfReconTotalSalesPresetThisMonth() { shelfTotalSalesSetPresetThisMonth('sconTotalSalesDateFrom', 'sconTotalSalesDateTo'); }
function loadShelfReconTotalSalesRange() {
  return shelfTotalSalesLoadRange({
    fromInputId: 'sconTotalSalesDateFrom', toInputId: 'sconTotalSalesDateTo',
    statusId: 'shelfReconTotalSalesStatus', headerId: 'shelfReconTotalSalesColHeader',
    setRange: (r) => { shelfReconTotalSalesRange = r; }, rerender: renderShelfReconciliationTableFromCache
  });
}
function clearShelfReconTotalSalesRange() {
  shelfTotalSalesClearRange({
    fromInputId: 'sconTotalSalesDateFrom', toInputId: 'sconTotalSalesDateTo',
    statusId: 'shelfReconTotalSalesStatus', headerId: 'shelfReconTotalSalesColHeader',
    setRange: (r) => { shelfReconTotalSalesRange = r; }, rerender: renderShelfReconciliationTableFromCache
  });
}
// rowHasMaVach(r, code)/rowMaVachEndsWith(r, code) — 1 mã hàng có thể đăng ký NHIỀU mã vạch hợp lệ
// (11/2026, đối tác bổ sung field `dsMaVach` ở API "Tồn Kho" theo đúng yêu cầu của mình — LỖI THẬT người
// dùng báo kèm ảnh chụp: quét/gõ ĐÚNG 1 mã vạch hợp lệ nhưng KHÔNG PHẢI mã vạch mặc định, VD mã hàng G7
// Cà Phê 3in1 đăng ký 3 mã vạch 8935024122310/8935024123096/8935024912607 nhưng trường `maVach` cũ chỉ
// giữ đúng 1 mã mặc định — hệ thống báo sai "không khớp" dù mã vạch đó hoàn toàn hợp lệ). `dsMaVach`
// (mảng, LUÔN chứa cả giá trị đang có ở `maVach`) là danh sách ĐẦY ĐỦ — dùng CHUNG 2 hàm này cho MỌI nơi
// so khớp mã vạch bên dưới, tránh lặp lại/lệch nhau logic. Dữ liệu cũ/dòng thiếu field này (chưa đồng bộ
// lại, hoặc đối tác chưa trả) vẫn hoạt động bình thường — rơi về đúng hành vi cũ (chỉ so `r.maVach`).
function rowHasMaVach(r, code) {
  if (!r || !code) return false;
  if (r.maVach === code) return true;
  return Array.isArray(r.dsMaVach) && r.dsMaVach.includes(code);
}
function rowMaVachEndsWith(r, code) {
  if (!r) return false;
  if (r.maVach && String(r.maVach).endsWith(code)) return true;
  return Array.isArray(r.dsMaVach) && r.dsMaVach.some(v => v && String(v).endsWith(code));
}
// So khớp 1 mã vạch đã quét/gõ tay với tồn kho hệ thống ĐÃ TẢI (đúng siêu thị người dùng, cùng tập dữ
// liệu picker đang dùng — KHÔNG gọi thêm route nào). code rỗng hoặc không khớp -> null.
function matchShelfSystemInventoryByMaVach(code) {
  if (!code) return null;
  return shelfSystemInventoryCache.find(r => rowHasMaVach(r, code)) || null;
}
// matchShelfSystemInventoryBySuffix(code) — hỗ trợ gõ tay CHỈ 6 SỐ CUỐI của Mã Vạch (NCC, bất kỳ mã vạch
// nào trong dsMaVach — không riêng mã mặc định) hoặc Mã Hàng (nội bộ) thay vì phải gõ đủ mã dài (Mã Vạch
// EAN-13 tới 13 số, dễ gõ sai/nhìn nhầm) — theo yêu cầu người dùng (11/2026, "kiểm tra 6 số cuối theo mã
// ncc hoặc nội bộ"). Dùng chung cho CẢ "📷 Ghi Nhận" (applyShelfBarcodeMatch()) lẫn "💲 Kiểm Tra Giá"
// (submitPriceCheck()) — CHỈ áp dụng khi input ĐÚNG 6 chữ số (không mò đoán với mã dài gõ sai 1-2 ký tự
// cuối — vẫn coi là "không khớp" như cũ, an toàn hơn là tự ý đoán nhầm). Trả về:
//   - null nếu Tồn Kho Hệ Thống (shelfSystemInventoryCache) không có dòng nào khớp.
//   - { unique: row } nếu khớp ĐÚNG 1 dòng duy nhất — đủ tin cậy để tự động điền/tra giá luôn.
//   - { candidates: [rows...] } nếu khớp NHIỀU dòng (6 số cuối không đủ phân biệt) — KHÔNG được tự ý
//     chọn đại 1 dòng (rủi ro hiện SAI giá/sai mã cho đúng-6-số-cuối-nhưng-khác-mã) — bắt buộc người
//     dùng tự chọn rõ ràng.
function matchShelfSystemInventoryBySuffix(code) {
  if (!/^\d{6}$/.test(code)) return null;
  const matches = shelfSystemInventoryCache.filter(r =>
    (r.maHang && String(r.maHang).endsWith(code)) || rowMaVachEndsWith(r, code)
  );
  if (!matches.length) return null;
  if (matches.length === 1) return { unique: matches[0] };
  return { candidates: matches };
}
function setShelfMaHangMatchNote(text, ok) {
  const el = document.getElementById('srMaHangMatchNote');
  if (!el) return;
  el.textContent = text || '';
  el.className = `text-[11px] mt-1 ${ok ? 'text-green-600' : 'text-gray-400'}`;
}
// LỖI THẬT tự phát hiện (có từ bản trước, 11/2026, không phải do đợt sửa này gây ra): sddSetOptions()
// chỉ lưu {value, label}, nhưng lúc bấm chọn 1 dòng gợi ý, core.js lại gán `input.value = item.label`
// (xem listener click [data-sdd-idx] ở core.js) — KHÔNG phải item.value. resolveShelfSystemInventoryInput()
// bản cũ so khớp theo đúng chuỗi "value" (không có "(tồn hệ thống N)") nên KHÔNG BAO GIỜ khớp được sau
// khi bấm chọn thật (chỉ khớp nếu người dùng tự gõ tay chính xác chuỗi đó, rất hiếm). Dùng 1 hàm DUY
// NHẤT dựng label để sddSetOptions() lẫn hàm so khớp lại luôn dùng CHUNG 1 công thức, không lệch nhau.
function buildShelfSystemInventoryLabel(r) {
  return `${r.maHang} — ${r.tenHang} (tồn hệ thống ${r.soLuongTon})${r.maVach ? ` [${r.maVach}]` : ''}`;
}
// Gọi 1 lần mỗi khi vào tab "📷 Ghi Nhận"/"💲 Kiểm Tra Giá" — populate cache + gợi ý tìm theo tên cho ô
// quét gộp (#srScanInput). KHÔNG còn ẩn/hiện khối nào theo 503/404 (12/2026, đổi cùng đợt gộp ô quét) —
// ô Nhận Diện Sản Phẩm LUÔN hiện, 503/404 chỉ đơn giản là cache rỗng (gõ tay vẫn hoạt động bình thường,
// không khớp gợi ý/tự động điền gì — y hệt trước đây khi "chưa cấu hình Mã Điểm").
function renderShelfSystemInventoryPicker(rows, offlineCapNhatLuc) {
  const noteEl = document.getElementById('srSystemInventoryOfflineNote');
  shelfSystemInventoryCache = rows;
  sddSetOptions('srSystemInventoryDropdown', rows.map(r => ({
    value: buildShelfSystemInventoryLabel(r), label: buildShelfSystemInventoryLabel(r)
  })));
  if (noteEl) {
    noteEl.textContent = offlineCapNhatLuc
      ? `🔌 Offline — dữ liệu tồn kho hệ thống cập nhật lúc ${new Date(offlineCapNhatLuc).toLocaleString('vi-VN')}, có thể chưa phải số mới nhất.`
      : '';
  }
}
async function loadShelfSystemInventoryForRecordPicker() {
  try {
    const res = await shelfFetch('/api/shelf-stock/system-inventory');
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) { shelfSystemInventoryCache = []; return; }
    const data = await res.json();
    const rows = Array.isArray(data.rows) ? data.rows : [];
    renderShelfSystemInventoryPicker(rows, null);
    cacheShelfSystemInventoryOffline(rows, data.capNhatLuc);
  } catch (err) {
    // fetch() throw (không phải response lỗi 503/404 ở trên) = LỖI MẠNG THẬT (cùng cách phân biệt
    // err instanceof TypeError đã dùng ở trySyncPendingShelfRecords()) — thử dùng bản cache offline gần
    // nhất trước khi để cache rỗng hẳn.
    const cached = err instanceof TypeError ? getShelfSystemInventoryOfflineFallback() : null;
    if (cached) {
      renderShelfSystemInventoryPicker(cached.rows, cached.capNhatLuc);
    } else {
      shelfSystemInventoryCache = [];
    }
  }
}
// matchShelfSystemInventoryByMaHang(code) — so khớp CHÍNH XÁC theo Mã Hàng (khác
// matchShelfSystemInventoryByMaVach() ở trên vốn so theo Mã Vạch).
function matchShelfSystemInventoryByMaHang(code) {
  if (!code) return null;
  return shelfSystemInventoryCache.find(r => r.maHang && r.maHang === code) || null;
}
// applyUnifiedScanMatch(code)/onUnifiedScanInputChanged() (12/2026, thay applyShelfBarcodeMatch()/
// onShelfMaVachTyped()/applyShelfMaHangMatch()/onShelfMaHangTyped()/resolveShelfSystemInventoryInput() —
// GỘP LÀM 1, theo phản hồi người dùng kèm ảnh chụp: tách riêng "Mã Vạch"/"Mã Hàng (nội bộ)" khiến quét
// camera xong không rõ thông tin đã vào đúng ô nào, dễ hiểu lầm). Dùng CHUNG 1 ô #srScanInput cho CẢ 4
// cách nhận diện cũ (quét camera / gõ Mã Vạch / gõ Mã Hàng nội bộ / tìm theo tên), giống hệt cơ chế
// "💲 Kiểm Tra Giá" (#pcMaHang) — thử khớp theo thứ tự: (1) đúng nhãn 1 gợi ý vừa CHỌN từ dropdown tìm
// theo tên (sddSetOptions() gán input.value = item.label lúc chọn — xem chú thích buildShelfSystemInventoryLabel()),
// (2) Mã Vạch (kể cả dsMaVach), (3) Mã Hàng nội bộ CHÍNH XÁC, (4) đúng 6 số cuối (chỉ nhận khi khớp DUY
// NHẤT). Khớp được thì điền CẢ #srSku (ẩn) + #srMaHang (ẩn) + Tên Sản Phẩm — không còn phân biệt "ô nào
// gõ" vì giờ chỉ còn 1 ô duy nhất.
function applyUnifiedScanMatch(code) {
  const trimmed = String(code || '').trim();
  // Mặc định tạm coi là Mã Vạch "thô" (đa số lượt gõ/quét LÀ mã vạch) — các nhánh khớp bên dưới sẽ TỰ ghi
  // đè đúng cả 2 ô theo dữ liệu thật; nhánh "không khớp" ở cuối hàm tự đoán lại theo định dạng (có thể đổi
  // sang Mã Hàng nếu không phải dãy số dài).
  document.getElementById('srSku').value = trimmed;
  document.getElementById('srMaHang').value = '';
  if (!trimmed) { setShelfMaHangMatchNote('', false); return; }
  const byVach = matchShelfSystemInventoryByMaVach(trimmed);
  if (byVach) {
    document.getElementById('srMaHang').value = byVach.maHang;
    document.getElementById('srSku').value = byVach.maVach || trimmed;
    document.getElementById('srProductName').value = byVach.tenHang;
    setShelfMaHangMatchNote(`✅ Đã khớp tồn kho hệ thống: ${byVach.tenHang}`, true);
    return;
  }
  const byMaHang = matchShelfSystemInventoryByMaHang(trimmed);
  if (byMaHang) {
    document.getElementById('srMaHang').value = byMaHang.maHang;
    document.getElementById('srSku').value = byMaHang.maVach || '';
    document.getElementById('srProductName').value = byMaHang.tenHang;
    setShelfMaHangMatchNote(`✅ Đã khớp tồn kho hệ thống: ${byMaHang.tenHang}`, true);
    return;
  }
  // Gõ tay ĐÚNG 6 chữ số (11/2026, yêu cầu người dùng) — thử khớp theo ĐUÔI (6 số cuối) của Mã Hàng/Mã
  // Vạch trước khi báo "không khớp" hẳn. Khớp NHIỀU dòng thì KHÔNG tự ý điền (rủi ro sai mã) — chỉ báo số
  // lượng, hướng người dùng gõ thêm vài ký tự tên để thu hẹp gợi ý dropdown.
  const suffixResult = matchShelfSystemInventoryBySuffix(trimmed);
  if (suffixResult?.unique) {
    const row = suffixResult.unique;
    document.getElementById('srMaHang').value = row.maHang;
    document.getElementById('srSku').value = row.maVach || trimmed;
    document.getElementById('srProductName').value = row.tenHang;
    setShelfMaHangMatchNote(`✅ Đã khớp tồn kho hệ thống theo 6 số cuối: ${row.tenHang}`, true);
    return;
  }
  if (suffixResult?.candidates) {
    setShelfMaHangMatchNote(`⚠️ 6 số cuối "${trimmed}" khớp ${suffixResult.candidates.length} mặt hàng khác nhau — gõ thêm vài ký tự tên sản phẩm để thu hẹp gợi ý.`, false);
    return;
  }
  // KHÔNG khớp tồn kho hệ thống — mã vạch mờ/sai, HOẶC hàng MỚI/mã tự quy ước nội bộ chưa có trong hệ
  // thống nguồn (cả 2 trường hợp vẫn ghi nhận thủ công được, Tên Sản Phẩm gõ tay). Tự đoán mã vừa gõ nên
  // vào Mã Vạch hay Mã Hàng THEO ĐỊNH DẠNG (12/2026, giữ lại khả năng gõ tay mã nội bộ tự đặt của bản 2-ô
  // cũ — mã dài ≥8 chữ số TOÀN SỐ khớp khuôn EAN/UPC thật -> Mã Vạch; còn lại (có chữ cái, hoặc ngắn hơn,
  // VD "SP001") -> Mã Hàng nội bộ tự đặt).
  if (/^\d{8,}$/.test(trimmed)) {
    document.getElementById('srSku').value = trimmed;
  } else {
    document.getElementById('srSku').value = '';
    document.getElementById('srMaHang').value = trimmed;
  }
  setShelfMaHangMatchNote('⚠️ Không khớp tồn kho hệ thống — vẫn có thể tự gõ Tên Sản Phẩm bên dưới để ghi nhận thủ công.', false);
}
function onUnifiedScanInputChanged(rawValue) {
  const text = String(rawValue || '').trim();
  // Vừa CHỌN 1 gợi ý từ dropdown tìm theo tên (input.value = item.label, xem chú thích
  // buildShelfSystemInventoryLabel() ở trên) — khớp THẲNG theo đúng nhãn, không cần đi qua
  // Mã Vạch/Mã Hàng/6-số-cuối (nhãn không phải mã thật, các bước đó chắc chắn không khớp).
  const bySelectedLabel = shelfSystemInventoryCache.find(r => buildShelfSystemInventoryLabel(r) === text);
  if (bySelectedLabel) {
    document.getElementById('srMaHang').value = bySelectedLabel.maHang;
    document.getElementById('srSku').value = bySelectedLabel.maVach || '';
    document.getElementById('srProductName').value = bySelectedLabel.tenHang;
    setShelfMaHangMatchNote(`✅ Đã chọn từ tồn kho hệ thống: ${bySelectedLabel.tenHang}`, true);
    return;
  }
  applyUnifiedScanMatch(text);
}
// resetShelfRecordForm() — nút "↺ Làm Mới" (data-op="confirmAndResetForm" data-arg0="srForm"
// data-arg1="resetShelfRecordForm", vanHanhSection.html) chỉ xoá trắng form đang nhập dở, KHÔNG đụng tới
// danh sách ghi nhận gần nhất/hàng đợi offline đã lưu. form.reset() tự đưa mọi input/hidden-input bên
// trong #srForm (kể cả #srShelfLocationId + dynamicFieldsContainer_SHELF_RECORD) về rỗng — chỉ còn
// #srMaHangMatchNote (1 thẻ <p>, không phải input nên form.reset() không chạm tới) là state hiển thị
// "đã khớp/chưa khớp picker" phải tự xoá riêng, nếu không sẽ còn sót lại ghi chú của lượt gõ trước dù
// mọi ô đã về rỗng.
function resetShelfRecordForm() {
  document.getElementById('srForm').reset();
  // form.reset() không đáng tin cậy cho <input type="hidden"> được GÁN GIÁ TRỊ BẰNG JS (không qua thuộc
  // tính value="..." tĩnh trong HTML) ở 1 số trình duyệt — tự xoá tay cho chắc. #srSku/#srMaHang (12/2026,
  // đổi thành hidden khi gộp ô Nhận Diện Sản Phẩm) CÙNG lớp lỗi với #srShelfLocationId — LỖI THẬT phát
  // hiện qua test hồi quy (test-shelf-subtab-real-click.js): không tự xoá tay thì vẫn còn sót giá trị cũ
  // dù ô "Nhận Diện Sản Phẩm" hiển thị đã về rỗng, dẫn tới lưu nhầm đúng Mã Vạch/Mã Hàng CŨ.
  document.getElementById('srShelfLocationId').value = '';
  document.getElementById('srSku').value = '';
  document.getElementById('srMaHang').value = '';
  setShelfMaHangMatchNote('', false);
}
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng kèm ảnh chụp — "vừa scan kệ hôm nay mà Trên Kệ Hôm Nay vẫn
// bằng 0"): r.createdAt/lastScannedAt lưu dạng chuỗi "HH:MM:SS D/M/YYYY" (formatCreatedAt(), lib/
// shelfRecordUpsert.js — GIỜ TRƯỚC NGÀY, không phải ISO) — `new Date(createdAt)` hiểu nhầm "D/M/YYYY"
// theo kiểu Mỹ M/D/YYYY (VD "09/11/2026" ngỡ là tháng 9 ngày 11, không phải ngày 9 tháng 11), khiến MỌI
// bản ghi dù vừa ghi nhận giây trước cũng luôn bị coi là "không phải hôm nay" — dùng parseVNDateTime()
// (core.js, parse đúng định dạng này) thay vì new Date() thô, cùng pattern đã dùng ở sortByCreatedAtDesc
// chỗ khác trong chính file này (dòng ~3844/4721).
function isShelfRecordCreatedToday(createdAt) {
  if (!createdAt) return false;
  const d = parseVNDateTime(createdAt) || new Date(createdAt);
  if (isNaN(d.getTime())) return false;
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}
// Badge "Hôm Nay/Quá Khứ" NGAY TRÊN DÒNG tab Hạn Sử Dụng (11/2026, theo yêu cầu người dùng: "cập nhật
// số lượng hôm nay mà không thấy tính vào Hôm Nay" — vừa vá kèm ở lib/shelfStockEdit.js::
// applyShelfRecordEdit() để "✏️ Sửa"/"💾 Cập Nhật"/"✅ Bán Hết" đều bump lastScannedAt. Badge này cho
// người dùng thấy NGAY trên tab Hạn Sử Dụng dòng nào vừa kiểm hôm nay / dòng nào đã lâu chưa đụng tới,
// không cần qua tab Đối Chiếu mới biết — cùng field lastScannedAt||createdAt, cùng hàm
// isShelfRecordCreatedToday() đã dùng cho cột "Trên Kệ Hôm Nay"/"Trên Kệ Quá Khứ".
function renderShelfScanRecencyBadge(r) {
  const raw = r.lastScannedAt || r.createdAt;
  if (!raw) return '';
  const d = parseVNDateTime(raw) || new Date(raw);
  if (isNaN(d.getTime())) return '';
  return isShelfRecordCreatedToday(raw)
    ? `<span class="block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700">🟢 Đã kiểm hôm nay</span>`
    : `<span class="block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-500">🕗 Lần cuối: ${escapeHtml(d.toLocaleDateString('vi-VN'))}</span>`;
}
// QUYẾT ĐỊNH THIẾT KẾ (chưa có đặc tả chính thức): "trên kệ hôm nay" của 1 mã hàng = TỔNG quantity của
// mọi shelfRecords tạo HÔM NAY có ĐÚNG maHang đó — CÙNG công thức "tổng hôm nay" đã dùng cho Ngưỡng Tồn
// (jobs/shelfStockThresholdAlert.js), để nhất quán trong toàn tính năng. Mã hàng hệ thống nào không có
// ghi nhận hôm nay -> trên kệ = 0 (Lệch), không ẩn dòng (người quản lý cần thấy rõ SKU nào CHƯA kiểm).
// setShelfReconHeader() — "đang đối chiếu với Mã Điểm nào" (11/2026, theo yêu cầu người dùng: "đối chiếu
// sai tôi không biết được"). maDiem LUÔN lấy từ response server (routes/shelfStock.js tự tra theo
// req.freshUser.dept, KHÔNG tin client) — hiện rõ để người dùng tự so lại đúng giá trị này với cột "Mã
// Điểm" ở Hệ Thống → Quản Trị → Quản Lý Danh Mục → Danh Mục Siêu Thị nếu nghi ngờ cấu hình API Tồn Kho
// trỏ nhầm siêu thị khác.
function setShelfReconHeader(maDiem, isError, errorMessage) {
  const headerEl = document.getElementById('shelfReconHeader');
  if (!headerEl) return;
  if (isError) {
    headerEl.className = 'bg-red-50 border border-red-200 rounded px-3 py-2 text-xs font-bold text-red-700';
    headerEl.textContent = errorMessage || `⚠️ Siêu Thị: ${getEffectiveShelfDept()} — chưa cấu hình Mã Điểm API Tồn Kho, không đối chiếu được (xem cột "Mã Điểm" ở Danh Mục Siêu Thị).`;
    return;
  }
  headerEl.className = 'bg-cyan-50 border border-cyan-200 rounded px-3 py-2 text-xs font-bold text-cyan-800';
  headerEl.textContent = `📍 Đang đối chiếu Siêu Thị: ${getEffectiveShelfDept()} — Mã Điểm: ${maDiem || '(không rõ)'}`;
}
// _shelfReconLastArgs/renderShelfReconciliationTableFromCache() (11/2026, theo yêu cầu phân trang) —
// renderShelfReconciliationTable() nhận 7 tham số (rows tải từ server, không đọc lại được từ DB.* như
// các bảng khác), nhưng cơ chế phân trang dùng chung (goToListPage()/changeListPageSize(), core.js) LUÔN
// gọi lại hàm render với ĐÚNG 0 tham số (xem renderCarRegs() làm mẫu). Lưu lại đúng 7 tham số của lần gọi
// GẦN NHẤT vào đây, dùng hàm bọc 0-tham-số này làm renderFnName cho phân trang — không tải lại từ server
// mỗi lần đổi trang.
// LỖI ĐÃ VÁ (11/2026, phát hiện qua đợt audit chuyên sâu): _shelfReconLastArgs là cache module-level,
// KHÔNG tự biết đổi siêu thị (qua ô "Chọn Siêu Thị Để Thao Tác", shelfAnyStoreAccess) — nếu đổi sang
// siêu thị B rồi loadShelfReconciliation() LỖI (siêu thị B chưa cấu hình Mã Điểm, mất mạng...), nhánh
// lỗi trước đây chỉ hiện thông báo trên bảng rồi return, KHÔNG xoá cache cũ của A — bấm "📥 Xuất Excel"
// (nút không tự disable lúc này) sẽ xuất "lai": Mã Hàng/Tồn Kho Hệ Thống CŨ của A nhưng Trên Kệ Hôm
// Nay/Quá Khứ lại tính theo getEffectiveShelfDept() MỚI là B — báo cáo sai lặng lẽ, không cảnh báo.
// Vá bằng 2 lớp: (1) _shelfReconLastArgsDept ghi lại ĐÚNG dept của cache, exportShelfReconciliationExcel()
// so sánh với dept hiện tại trước khi xuất; (2) loadShelfReconciliation() xoá cache NGAY khi bắt đầu tải
// (trước cả khi biết thành công hay lỗi) — vừa chặn luôn trường hợp lỗi phía trên, vừa chặn thêm trường
// hợp bấm Xuất Excel đúng lúc đang tải (cache rỗng -> báo "chưa có dữ liệu" thay vì xuất nhầm).
let _shelfReconLastArgs = null;
let _shelfReconLastArgsDept = null;
function renderShelfReconciliationTableFromCache() {
  if (_shelfReconLastArgs) renderShelfReconciliationTable(..._shelfReconLastArgs);
}
// Bộ lọc "📊 Đối Chiếu" (11/2026, theo yêu cầu người dùng — cùng đợt với Ghi Nhận/Hạn Sử Dụng/Ngưỡng
// Tồn) — lọc trên ĐÚNG `rows` đã tải (cache _shelfReconLastArgs), KHÔNG gọi lại API. "Kết Quả" so khớp
// theo đúng công thức diff ở renderShelfReconciliationTable() (shelfTotal hôm nay - soLuongTon).
let shelfReconFilters = { maHang: '', tenHang: '', status: '' };
let _shelfReconFilterCollapsed = true;
function toggleShelfReconFilterPanel() {
  _shelfReconFilterCollapsed = !_shelfReconFilterCollapsed;
  const panel = document.getElementById('shelfReconFilterPanel');
  const btn = document.getElementById('btnToggleShelfReconFilter');
  if (panel) panel.classList.toggle('hidden', _shelfReconFilterCollapsed);
  if (btn) btn.textContent = _shelfReconFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function onShelfReconFilterChanged() {
  shelfReconFilters = {
    maHang: document.getElementById('sconMaHang')?.value.trim() || '',
    tenHang: document.getElementById('sconTenHang')?.value.trim() || '',
    status: document.getElementById('sconStatus')?.value || ''
  };
  resetListPage('shelfRecon');
  renderShelfReconciliationTableFromCache();
}
function clearShelfReconFilters() {
  ['sconMaHang', 'sconTenHang'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  const statusEl = document.getElementById('sconStatus'); if (statusEl) statusEl.value = '';
  shelfReconFilters = { maHang: '', tenHang: '', status: '' };
  resetListPage('shelfRecon');
  renderShelfReconciliationTableFromCache();
}
function shelfReconHasActiveFilter() {
  const f = shelfReconFilters;
  return !!(f.maHang || f.tenHang || f.status);
}
function shelfReconRowMatchesFilters(r, todayByMaHang) {
  const f = shelfReconFilters;
  if (!shelfFilterTextMatch(r.maHang, f.maHang)) return false;
  if (!shelfFilterTextMatch(r.tenHang, f.tenHang)) return false;
  if (f.status) {
    const isMatch = ((todayByMaHang[r.maHang] || 0) - Number(r.soLuongTon || 0)) === 0;
    if (f.status === 'match' && !isMatch) return false;
    if (f.status === 'mismatch' && isMatch) return false;
  }
  return true;
}
function renderShelfReconciliationTable(rows, capNhatLuc, isOffline, maDiem, totalSystemSkuCount, scannedTodayCount, scannedEverCount) {
  _shelfReconLastArgs = [rows, capNhatLuc, isOffline, maDiem, totalSystemSkuCount, scannedTodayCount, scannedEverCount];
  _shelfReconLastArgsDept = getEffectiveShelfDept();
  const tbody = document.getElementById('vhShelfReconBody');
  const noteEl = document.getElementById('shelfReconNote');
  setShelfReconHeader(maDiem, false);
  const todayByMaHang = {};
  // "Trên Kệ Quá Khứ" (11/2026, theo yêu cầu người dùng: "thêm cột trên kệ quá khứ để theo dõi/báo cáo
  // sau này, nếu chỉ hôm nay sẽ không hiện kệ đã scan trước") — tổng quantity của các ghi nhận KHÔNG
  // phải hôm nay (lần quét gần nhất đã cũ hơn), CÙNG công thức "cộng dồn theo maHang" như todayByMaHang,
  // chỉ đảo điều kiện ngày. CHỈ để xem/tham khảo — KHÔNG đưa vào cột "Kết Quả" (xem badge bên dưới, vẫn
  // giữ nguyên so Hôm Nay vs Tồn Kho Hệ Thống như trước, theo xác nhận của người dùng).
  const pastByMaHang = {};
  // Vá kèm (11/2026, phát hiện trong lúc xây lại Đối Chiếu theo yêu cầu "chỉ đối chiếu mã đã scan"): lọc
  // THÊM theo r.dept === currentUser.dept — thiếu dòng này thì 1 mã hàng được NHIỀU siêu thị cùng scan
  // trong ngày sẽ bị cộng dồn nhầm số lượng của siêu thị khác vào "Trên Kệ Hôm Nay" của siêu thị mình
  // (giống đúng cách computeShelfThresholdTodayTotals() ở Ngưỡng Tồn đã lọc đúng từ trước).
  (DB.shelfRecords || []).forEach(r => {
    if (!r.maHang || r.dept !== getEffectiveShelfDept()) return;
    if (isShelfRecordCreatedToday(r.lastScannedAt || r.createdAt)) {
      todayByMaHang[r.maHang] = (todayByMaHang[r.maHang] || 0) + Number(r.quantity || 0);
    } else {
      pastByMaHang[r.maHang] = (pastByMaHang[r.maHang] || 0) + Number(r.quantity || 0);
    }
  });
  sddSetOptions('sconMaHangDropdown', [...new Set(rows.map(r => r.maHang).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')));
  sddSetOptions('sconTenHangDropdown', [...new Set(rows.map(r => r.tenHang).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')));
  const filteredRows = shelfReconHasActiveFilter() ? rows.filter(r => shelfReconRowMatchesFilters(r, todayByMaHang)) : rows;
  const paginationEl = document.getElementById('paginationContainer_shelfRecon');
  if (paginationEl) paginationEl.innerHTML = buildPaginationBoxHTML('shelfRecon', 'renderShelfReconciliationTableFromCache');
  const pageRows = paginateList('shelfRecon', filteredRows, 'renderShelfReconciliationTableFromCache', 'mã hàng');
  // "Bán Hôm Nay"/"Tổng Bán" (12/2026, MỚI thêm vào Đối Chiếu — trước đây tab này chưa có số liệu bán
  // hàng) — khác Ghi Nhận/Hạn Sử Dụng (phân bổ FEFO theo TỪNG LÔ), ở đây bảng đã gộp theo MÃ HÀNG sẵn
  // (không theo lô) nên đọc THẲNG từ cache, không cần FEFO.
  const reconSalesTodayByMaHang = (shelfSalesQuantityCache && shelfSalesQuantityCache.byMaHang) || null;
  const activeReconRange = shelfTotalSalesRangeForCurrentDept(shelfReconTotalSalesRange, 'shelfReconTotalSalesColHeader');
  const reconSalesTotalByMaHang = activeReconRange ? activeReconRange.byMaHang : reconSalesTodayByMaHang;
  tbody.innerHTML = pageRows.length ? pageRows.map(r => {
    const shelfTotal = todayByMaHang[r.maHang] || 0;
    const pastTotal = pastByMaHang[r.maHang] || 0;
    const diff = shelfTotal - Number(r.soLuongTon || 0);
    const badge = diff === 0
      ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-700">Khớp</span>`
      : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700">Lệch ${diff > 0 ? '+' : ''}${diff}</span>`;
    const soldToday = shelfSoldQtyOrNull(reconSalesTodayByMaHang, r.maHang);
    const totalSold = shelfSoldQtyOrNull(reconSalesTotalByMaHang, r.maHang);
    const soldTodayCell = soldToday === null ? '<span class="text-gray-400 italic">—</span>' : escapeHtml(String(soldToday));
    const totalSoldCell = totalSold === null ? '<span class="text-gray-400 italic">—</span>' : escapeHtml(String(totalSold));
    return `
    <tr class="border-b">
      <td class="p-2">${escapeHtml(r.maHang || '')}</td>
      <td class="p-2">${escapeHtml(r.tenHang || '')}</td>
      <td class="p-2 text-right">${escapeHtml(String(r.soLuongTon ?? ''))}</td>
      <td class="p-2 text-right">${escapeHtml(String(shelfTotal))}</td>
      <td class="p-2 text-right text-gray-500">${escapeHtml(String(pastTotal))}</td>
      <td class="p-2 text-right">${soldTodayCell}</td>
      <td class="p-2 text-right">${totalSoldCell}</td>
      <td class="p-2">${badge}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="8" class="p-3 text-center text-gray-400">${rows.length ? 'Không có mã hàng khớp bộ lọc' : 'Chưa có mã hàng nào từng được scan lên kệ — chưa cần đối chiếu'}</td></tr>`;
  if (noteEl) {
    const asOf = capNhatLuc ? `Tồn kho hệ thống cập nhật lúc ${new Date(capNhatLuc).toLocaleString('vi-VN')}.` : '';
    const offlinePrefix = isOffline ? '🔌 Offline — dữ liệu có thể chưa phải số mới nhất. ' : '';
    // scannedEverCount/totalSystemSkuCount (11/2026, mở rộng từ scannedTodayCount cũ sau khi thêm cột
    // "Trên Kệ Quá Khứ" — bảng giờ hiện CẢ mã chỉ scan trong quá khứ, không chỉ hôm nay) — minh bạch cho
    // người dùng biết màn này ĐÃ CHỦ ĐỘNG bỏ qua phần lớn tồn kho hệ thống (các mã chưa từng scan lần
    // nào), không phải lỗi/thiếu dữ liệu.
    const scopeCount = typeof scannedEverCount === 'number' ? scannedEverCount : scannedTodayCount;
    const scopeNote = (typeof scopeCount === 'number' && typeof totalSystemSkuCount === 'number')
      ? ` Chỉ đối chiếu ${scopeCount}/${totalSystemSkuCount} mã hàng hệ thống — đúng các mã ĐÃ TỪNG SCAN lên kệ (hôm nay hoặc trước đây; mã chưa scan lần nào được bỏ qua để màn tải nhanh, không ảnh hưởng hiệu năng chung).`
      : '';
    noteEl.textContent = `${offlinePrefix}${asOf} "Trên kệ hôm nay" chỉ tính các ghi nhận HÔM NAY có điền Mã Hàng (nội bộ); "Trên kệ quá khứ" tính các ghi nhận TRƯỚC HÔM NAY của cùng mã hàng (chỉ để xem/theo dõi, không tính vào Kết Quả) — qua picker, camera tự khớp mã vạch, hoặc gõ tay trực tiếp đều tính; ghi nhận bỏ trống Mã Hàng không tham gia đối chiếu.${scopeNote}`;
  }
}
// exportShelfReconciliationExcel() (11/2026, theo yêu cầu người dùng) — dùng lại ĐÚNG dữ liệu của lần
// tải gần nhất (_shelfReconLastArgs, KHÔNG gọi lại API) + tính lại CHÍNH XÁC cùng công thức
// todayByMaHang/pastByMaHang như renderShelfReconciliationTable() ở trên, xuất TOÀN BỘ (không bị cắt
// theo trang). KHÔNG có bộ lọc ngày tháng (theo xác nhận của người dùng — bảng này gộp theo mã hàng,
// không có 1 ngày cụ thể cho từng dòng để lọc).
function exportShelfReconciliationExcel() {
  if (!_shelfReconLastArgs) return alert('Chưa có dữ liệu đối chiếu để xuất — mở lại tab "📊 Đối Chiếu" rồi thử lại.');
  // Chặn xuất "lai" siêu thị (xem chú thích tại _shelfReconLastArgsDept) — cache vẫn CÓ nhưng thuộc 1
  // siêu thị KHÁC với siêu thị đang xem hiện tại (đổi siêu thị xong tải lỗi/đang tải dở).
  if (_shelfReconLastArgsDept !== getEffectiveShelfDept()) return alert('Dữ liệu đối chiếu đang tải lại hoặc chưa khớp đúng siêu thị đang xem — đợi tải xong rồi thử lại.');
  const [rows] = _shelfReconLastArgs;
  if (!rows || !rows.length) return alert('Chưa có mã hàng nào để xuất.');
  const todayByMaHang = {};
  const pastByMaHang = {};
  (DB.shelfRecords || []).forEach(r => {
    if (!r.maHang || r.dept !== getEffectiveShelfDept()) return;
    if (isShelfRecordCreatedToday(r.lastScannedAt || r.createdAt)) {
      todayByMaHang[r.maHang] = (todayByMaHang[r.maHang] || 0) + Number(r.quantity || 0);
    } else {
      pastByMaHang[r.maHang] = (pastByMaHang[r.maHang] || 0) + Number(r.quantity || 0);
    }
  });
  const reconSalesTodayByMaHang = (shelfSalesQuantityCache && shelfSalesQuantityCache.byMaHang) || null;
  const activeReconRange = shelfTotalSalesRangeForCurrentDept(shelfReconTotalSalesRange);
  const reconSalesTotalByMaHang = activeReconRange ? activeReconRange.byMaHang : reconSalesTodayByMaHang;
  const columns = [
    { header: 'Mã Hàng', key: 'maHang', width: 14 },
    { header: 'Tên Hàng', key: 'tenHang', width: 30 },
    { header: 'Tồn Kho Hệ Thống', key: 'soLuongTon', width: 16 },
    { header: 'Trên Kệ Hôm Nay', key: 'shelfTotal', width: 16 },
    { header: 'Trên Kệ Quá Khứ', key: 'pastTotal', width: 16 },
    { header: 'Bán Hôm Nay', key: 'soldToday', width: 14 },
    { header: activeReconRange ? `Tổng Bán (${formatDateVN(activeReconRange.dateFrom)} - ${formatDateVN(activeReconRange.dateTo)})` : 'Tổng Bán (hôm nay)', key: 'totalSold', width: 22 },
    { header: 'Kết Quả', key: 'ketQua', width: 18 }
  ];
  const dataRows = rows.map(r => {
    const shelfTotal = todayByMaHang[r.maHang] || 0;
    const pastTotal = pastByMaHang[r.maHang] || 0;
    const diff = shelfTotal - Number(r.soLuongTon || 0);
    return {
      maHang: r.maHang || '', tenHang: r.tenHang || '', soLuongTon: Number(r.soLuongTon) || 0,
      shelfTotal, pastTotal,
      soldToday: shelfSoldQtyOrNull(reconSalesTodayByMaHang, r.maHang) ?? '',
      totalSold: shelfSoldQtyOrNull(reconSalesTotalByMaHang, r.maHang) ?? '',
      ketQua: diff === 0 ? 'Khớp' : `Lệch ${diff > 0 ? '+' : ''}${diff}`
    };
  });
  downloadXlsxFromServer(`DoiChieuKeHangHoa_${new Date().toISOString().slice(0, 10)}.xlsx`, 'DoiChieu', columns, dataRows);
}
async function loadShelfReconciliation() {
  const tbody = document.getElementById('vhShelfReconBody');
  const noteEl = document.getElementById('shelfReconNote');
  if (!tbody) return;
  // Xoá cache CŨ ngay khi bắt đầu tải lại (xem chú thích tại _shelfReconLastArgsDept) — nếu lần tải này
  // lỗi (chưa cấu hình Mã Điểm, mất mạng không có fallback offline...) hoặc người dùng bấm "📥 Xuất Excel"
  // đúng lúc đang tải dở, exportShelfReconciliationExcel() sẽ thấy cache rỗng và báo "chưa có dữ liệu"
  // thay vì âm thầm xuất nhầm dữ liệu CŨ của siêu thị trước đó.
  _shelfReconLastArgs = null;
  _shelfReconLastArgsDept = null;
  // Cache-first (MỚI, 12/2026, theo yêu cầu người dùng — xem docs/kiem-ke-kiem-soat-offline.md "Đối Chiếu
  // Offline"): tồn kho hệ thống vốn CHỈ được server đồng bộ ngầm ~20 phút/lần (jobs/inventorySync.js) —
  // "gọi live" mỗi lần vào tab KHÔNG hề mới hơn bản cache đã có, nên hiện NGAY bản cache sẵn có (nếu có)
  // rồi mới âm thầm làm mới ngầm phía sau (CÙNG khuôn syncShelfPriceCatalogSilently() của Kiểm Tra Giá),
  // thay vì bắt người dùng chờ roundtrip mỗi lần vào tab — và vẫn xem được khi mất mạng hẳn.
  const cachedFirst = getShelfSystemInventoryOfflineFallback('recon');
  if (cachedFirst) {
    renderShelfReconciliationTable(cachedFirst.rows, cachedFirst.capNhatLuc, true, cachedFirst.maDiem);
  } else {
    tbody.innerHTML = `<tr><td colspan="8" class="p-3 text-center text-gray-400">Đang tải...</td></tr>`;
    if (noteEl) noteEl.textContent = '';
  }
  try {
    // scope=recon (11/2026, theo yêu cầu người dùng: "chỉ đối chiếu cho những mã đã scan lên kệ... không
    // thì quá nhiều khi siêu thị ấn cùng một lúc có thể gây treo ứng dụng", MỞ RỘNG cùng tháng sang "đã
    // TỪNG scan" để có dữ liệu cho cột "Trên Kệ Quá Khứ") — server tự lọc CHỈ trả về các mã đã TỪNG scan
    // lên kệ (hôm nay hoặc trước đây) của ĐÚNG siêu thị mình (xem routes/shelfStock.js), thay vì nguyên
    // mảng tồn kho hệ thống (có thể lên tới hàng chục nghìn dòng/siêu thị) như trước đây.
    const res = await shelfFetch('/api/shelf-stock/system-inventory?scope=recon');
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      // ĐÃ hiện bản cache ở trên (cachedFirst) thì GIỮ NGUYÊN, không ghi đè bằng lỗi nghiệp vụ của lần làm
      // mới NGẦM này (người dùng vẫn đang xem đúng dữ liệu hợp lệ, chỉ là chưa mới nhất) — chỉ hiện lỗi to
      // khi đây là lần tải ĐẦU (chưa có gì để xem).
      if (!cachedFirst) {
        // isError=true ở đây BAO GỒM cả lỗi 404 "chưa cấu hình Mã Điểm" — chính kịch bản người dùng nhắc
        // ("đối chiếu sai tôi không biết được"): phải nói rõ NGAY ở header đang thiếu cấu hình cho ĐÚNG
        // siêu thị nào, không chỉ im lặng hiện dòng lỗi nhỏ trong bảng.
        setShelfReconHeader(null, true);
        tbody.innerHTML = `<tr><td colspan="8" class="p-3 text-center text-red-500">${escapeHtml(body.error || 'Không tải được dữ liệu tồn kho hệ thống')}</td></tr>`;
      }
      return;
    }
    const rows = Array.isArray(body.rows) ? body.rows : [];
    renderShelfReconciliationTable(rows, body.capNhatLuc, false, body.maDiem, body.totalSystemSkuCount, body.scannedTodayCount, body.scannedEverCount);
    // cacheKey='recon' — cache RIÊNG, không lẫn với cache đầy đủ của picker/Hạn Sử Dụng (xem chú thích
    // shelfOfflineReconCache).
    cacheShelfSystemInventoryOffline(rows, body.capNhatLuc, body.maDiem, 'recon');
  } catch (err) {
    // fetch() throw = LỖI MẠNG THẬT (không phải response lỗi 503/404 ở trên, đã xử lý riêng) — cùng cách
    // phân biệt err instanceof TypeError đã dùng ở trySyncPendingShelfRecords(). Lỗi nghiệp vụ (chưa cấu
    // hình Mã Điểm...) KHÔNG rơi vào đây, luôn hiện đúng thông báo server trả về ở nhánh !res.ok trên.
    // cachedFirst ĐÃ hiện sẵn ở đầu hàm (nếu có) — mất mạng lúc làm mới ngầm không cần làm gì thêm, chỉ
    // báo lỗi to khi ĐÂY LÀ LẦN ĐẦU chưa có gì để xem (chưa từng cache lần nào trên máy này).
    if (!cachedFirst) {
      setShelfReconHeader(null, true, `⚠️ Siêu Thị: ${getEffectiveShelfDept()} — không thể kết nối tới máy chủ để đối chiếu.`);
      tbody.innerHTML = `<tr><td colspan="5" class="p-3 text-center text-red-500">Không thể kết nối tới máy chủ</td></tr>`;
    }
  }
}
// ===== "✉️ Người Nhận Email Báo Cáo Lệch" (11/2026, theo yêu cầu người dùng "đối chiếu cũng sẽ đặt
// lịch gửi email") — picker dept-scoped, CHỈ hiện cho người có quyền quản lý Quầy Kệ/Ngưỡng Tồn
// (canManageShelfLocationsClient()) — quyết định ai nhận email là thao tác quản lý. Server (routes/
// shelfStock.js GET/PUT /recon-recipients) re-validate lại toàn bộ, không tin riêng lọc phía client.
async function renderShelfReconExtraRecipientsSection() {
  const wrap = document.getElementById('shelfReconRecipientsWrap');
  if (!wrap) return;
  if (!canManageShelfLocationsClient(currentUser)) { wrap.classList.add('hidden'); return; }
  wrap.classList.remove('hidden');
  try {
    const res = await shelfFetch('/api/shelf-stock/recon-recipients');
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) { wrap.classList.add('hidden'); return; }
    const body = await res.json();
    const candidates = (DB.users || []).filter(u => u && u.dept === getEffectiveShelfDept() && u.active !== false);
    renderPeopleMultiSelect('shelfReconRecipientsPicker', candidates, body.extraRecipientUsernames || [], 'shelfReconRecipientCheckbox', {});
  } catch (err) {
    wrap.classList.add('hidden');
  }
}
async function saveShelfReconExtraRecipients() {
  const extraRecipientUsernames = [...document.querySelectorAll('input.shelfReconRecipientCheckbox:checked')].map(cb => cb.value);
  try {
    const res = await shelfFetch('/api/shelf-stock/recon-recipients', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ extraRecipientUsernames })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không lưu được người nhận'}`);
    logSystemAction('UPDATE', 'UPDATE_SHELF_RECON_RECIPIENTS', `Cập nhật người nhận email Đối Chiếu (${extraRecipientUsernames.length} người).`, 'SUCCESS', 'SHELF_RECON');
    alert('✅ Đã lưu người nhận thành công!');
  } catch (err) {
    alert('⛔ Không thể kết nối tới máy chủ để lưu người nhận');
  }
}

// ===== "📑 Báo Cáo" (MỚI, 11/2026, theo yêu cầu người dùng: "thêm 1 mục báo cáo để các siêu thị tự báo
// cáo danh sách những mặt hàng đã được đưa lên kệ") — liệt kê TỪNG ghi nhận (không gộp theo mã như Đối
// Chiếu), kèm Trạng Thái (Đang theo dõi/Đã bán hết) + Tồn Kho Hệ Thống. Phạm vi xem TỰ ĐỘNG qua
// DB.shelfRecords (đã lọc sẵn server-side qua filterShelfRecordsForUser(), routes/data.js) — nhân viên
// siêu thị thường chỉ CÓ dữ liệu đúng siêu thị mình trong tay nên tự nhiên chỉ thấy đúng siêu thị mình
// (đúng yêu cầu "siêu thị login vào chỉ xem báo cáo siêu thị đấy thôi"); người có quyền shelfReportView
// (Quản lý vùng/Ban điều hành) có NHIỀU dept trong DB.shelfRecords nên bảng tự "nở" thêm cột + bộ lọc
// Siêu Thị — ĐÂY CHÍNH LÀ "báo cáo tổng hợp" người quản lý xem, không cần dựng 2 màn UI riêng.
let shelfReportSystemInventoryCache = null; // { multi:false, maDiem, dept, rows: Map(maHang->soLuongTon) } HOẶC { multi:true, byDept: Map(dept -> Map(maHang->soLuongTon)) }

// "Bán Hôm Nay"/"Tổng Bán" cho "📑 Báo Cáo" (12/2026, theo yêu cầu người dùng — 2 cột RIÊNG BIỆT hiện
// ĐỒNG THỜI, khác bản đầu chỉ có 1 cột đổi nhãn qua lại) — RIÊNG với shelfSalesQuantityCache (dùng cho
// Ghi Nhận/Hạn Sử Dụng/Ngưỡng Tồn/Đối Chiếu ở trên, LUÔN đúng 1 siêu thị mình) vì Báo Cáo cần xem nhiều
// siêu thị cùng lúc (quyền shelfReportView).
// shelfReportSalesQuantityCache = "Bán Hôm Nay" — LUÔN cố định đúng nghĩa đen "hôm nay", KHÔNG đổi theo
// panel chọn khoảng ngày. { byDept: Map(dept -> Map(maHang->soLuongBan)), dayCount:1 } hoặc null.
let shelfReportSalesQuantityCache = null;
// shelfReportSalesRangeCache = "Tổng Bán" — null (mặc định = TRÙNG với "Bán Hôm Nay", đúng yêu cầu "nếu
// ko chọn mặc định ngày hôm nay") hoặc { byDept, dayCount, dateFrom, dateTo } sau khi chọn qua panel
// "🔍 Xem Số Lượng Bán Theo Khoảng Ngày".
let shelfReportSalesRangeCache = null;
// silent (tự cập nhật ngầm): mất mạng thoáng qua thì giữ số đã lấy trong ngày, không xoá cột về "—".
async function loadShelfReportSalesQuantityToday(silent) {
  const seq = ++shelfSalesLoadSeq;
  const keepOld = () => silent && shelfReportSalesQuantityCache && shelfReportSalesQuantityCache.day === toShelfIsoDateOnly(new Date());
  const isMulti = shelfReportIsMultiStore();
  try {
    if (isMulti) {
      const res = await fetch('/api/shelf-stock/sales-quantity/report-all');
      if (res.status === 401) return handleSessionExpired();
      const body = await res.json().catch(() => ({}));
      if (seq !== shelfSalesLoadSeq) return;
      if (res.status >= 500 && keepOld()) return;
      if (!res.ok) { shelfReportSalesQuantityCache = null; setShelfSalesStatus(false, body.error || 'Chưa lấy được số bán hôm nay.'); return; }
      const names = (list) => list.slice(0, 5).join(', ') + (list.length > 5 ? ` và ${list.length - 5} siêu thị khác` : '');
      const missing = [
        (body.noData || []).length ? `Chưa đủ số bán hôm nay: ${names(body.noData)}.` : '',
        (body.noCode || []).length ? `Chưa khai Mã Điểm: ${names(body.noCode)}.` : ''
      ].filter(Boolean).join(' ');
      if (Object.keys(body.byDept || {}).length) setShelfSalesStatus(true, `${shelfSalesUpdatedText(body)} ${missing}`.trim());
      else setShelfSalesStatus(false, `Chưa có số bán hôm nay. ${body.note || ''} ${missing}`.trim());
      const byDept = new Map();
      Object.entries(body.byDept || {}).forEach(([dept, byMaHang]) => {
        const m = new Map();
        Object.entries(byMaHang || {}).forEach(([maHang, qty]) => m.set(maHang, qty));
        byDept.set(dept, m);
      });
      shelfReportSalesQuantityCache = { byDept, dayCount: 1, day: toShelfIsoDateOnly(new Date()) };
    } else {
      const res = await shelfFetch('/api/shelf-stock/sales-quantity');
      if (res.status === 401) return handleSessionExpired();
      const body = await res.json().catch(() => ({}));
      if (seq !== shelfSalesLoadSeq) return;
      if (res.status >= 500 && keepOld()) return;
      if (!res.ok) { shelfReportSalesQuantityCache = null; setShelfSalesStatus(false, body.error || 'Chưa lấy được số bán hôm nay.'); return; }
      setShelfSalesStatus(true, shelfSalesUpdatedText(body));
      const m = new Map();
      Object.entries(body.byMaHang || {}).forEach(([maHang, qty]) => m.set(maHang, qty));
      shelfReportSalesQuantityCache = { byDept: new Map([[getEffectiveShelfDept(), m]]), dayCount: 1, day: toShelfIsoDateOnly(new Date()) };
    }
  } catch (err) {
    if (seq !== shelfSalesLoadSeq) return;
    if (keepOld()) return;
    shelfReportSalesQuantityCache = null;
    setShelfSalesStatus(false, 'Mất kết nối, chưa lấy được số bán hôm nay.');
  }
}
function toShelfIsoDateOnly(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function toggleShelfSalesQtyRangePanel() {
  const panel = document.getElementById('shelfSalesQtyRangePanel');
  const btn = document.getElementById('btnToggleShelfSalesQtyRange');
  if (!panel || !btn) return;
  const willShow = panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !willShow);
  btn.textContent = willShow ? '➖ Ẩn Bộ Chọn Khoảng Ngày' : '🔍 Xem Số Lượng Bán Theo Khoảng Ngày';
}
function setShelfSalesQtyRangePreset(days) {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (Number(days) - 1));
  const fromEl = document.getElementById('srpSalesQtyDateFrom');
  const toEl = document.getElementById('srpSalesQtyDateTo');
  if (fromEl) fromEl.value = toShelfIsoDateOnly(from);
  if (toEl) toEl.value = toShelfIsoDateOnly(to);
}
function setShelfSalesQtyRangePresetThisMonth() {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  const fromEl = document.getElementById('srpSalesQtyDateFrom');
  const toEl = document.getElementById('srpSalesQtyDateTo');
  if (fromEl) fromEl.value = toShelfIsoDateOnly(from);
  if (toEl) toEl.value = toShelfIsoDateOnly(now);
}
let shelfSalesQtyRangeSeq = 0; // cùng mục đích với shelfTotalSalesSeq
async function loadShelfSalesQtyRange(range) {
  const dateFrom = (range && range.dateFrom) || document.getElementById('srpSalesQtyDateFrom')?.value || '';
  const dateTo = (range && range.dateTo) || document.getElementById('srpSalesQtyDateTo')?.value || '';
  const statusEl = document.getElementById('shelfSalesQtyRangeStatus');
  if (!dateFrom || !dateTo) { if (statusEl) statusEl.textContent = '⚠️ Vui lòng chọn đủ Từ Ngày và Đến Ngày.'; return; }
  if (statusEl) statusEl.textContent = '⏳ Đang tải, khoảng ngày dài có thể mất vài phút...';
  const seq = ++shelfSalesQtyRangeSeq;
  try {
    const res = await fetch(`/api/shelf-stock/sales-quantity/report-range?dateFrom=${encodeURIComponent(dateFrom)}&dateTo=${encodeURIComponent(dateTo)}`);
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (seq !== shelfSalesQtyRangeSeq) return;
    if (!res.ok) { if (statusEl) statusEl.textContent = `⛔ ${body.error || 'Lỗi tải Số Lượng Bán theo khoảng ngày.'}`; return; }
    const byDept = new Map();
    Object.entries(body.byDept || {}).forEach(([dept, byMaHang]) => {
      const m = new Map();
      Object.entries(byMaHang || {}).forEach(([maHang, qty]) => m.set(maHang, qty));
      byDept.set(dept, m);
    });
    shelfReportSalesRangeCache = { byDept, dayCount: body.dayCount || 1, dateFrom, dateTo };
    const headerEl = document.getElementById('shelfReportTotalSalesColHeader');
    if (headerEl) headerEl.innerHTML = `Tổng Bán<br><span class="font-normal text-[10px] text-gray-400">(${formatDateVN(dateFrom)} - ${formatDateVN(dateTo)})</span>`;
    if (statusEl) statusEl.textContent = `✅ Đang xem Tổng Bán từ ${formatDateVN(dateFrom)} đến ${formatDateVN(dateTo)} (${body.dayCount || 1} ngày).`;
    renderShelfReportTable();
  } catch (err) {
    if (statusEl && seq === shelfSalesQtyRangeSeq) statusEl.textContent = '⛔ Lỗi mạng khi tải Số Lượng Bán theo khoảng ngày.';
  }
}
function clearShelfSalesQtyRange() {
  shelfSalesQtyRangeSeq++;
  shelfReportSalesRangeCache = null;
  const headerEl = document.getElementById('shelfReportTotalSalesColHeader');
  if (headerEl) headerEl.innerHTML = 'Tổng Bán<br><span class="font-normal text-[10px] text-gray-400">(hôm nay)</span>';
  const statusEl = document.getElementById('shelfSalesQtyRangeStatus');
  if (statusEl) statusEl.textContent = '';
  const fromEl = document.getElementById('srpSalesQtyDateFrom');
  const toEl = document.getElementById('srpSalesQtyDateTo');
  if (fromEl) fromEl.value = '';
  if (toEl) toEl.value = '';
  renderShelfReportTable();
}

// LỖI ĐÃ VÁ (11/2026, người dùng báo kèm ảnh chụp: xem "Tất cả siêu thị" ở tab "📑 Báo Cáo" cột "Tồn Kho
// Hệ Thống" hiện trống "—" cho MỌI dòng, chọn đúng 1 siêu thị thì hiện bình thường — "để tôi có bc tổng
// quan"): TRƯỚC ĐÂY CHỈ gọi scope=recon (tra ĐÚNG 1 siêu thị của effectiveUser) bất kể đang xem 1 hay
// nhiều siêu thị — populateShelfReportStoreFilter() (xác định có đang xem NHIỀU siêu thị hay không, dựa
// vào DB.shelfRecords) giờ chạy TRƯỚC để quyết định gọi route nào: nhiều siêu thị (quyền shelfReportView)
// gọi route MỚI /system-inventory/report-all (trả về theo TỪNG siêu thị được phép xem, 1 lượt SQL duy
// nhất cho mọi siêu thị — xem routes/shelfStock.js), đúng 1 siêu thị vẫn giữ nguyên scope=recon như cũ.
//
// LỖI ĐÃ VÁ (11/2026, người dùng báo kèm ảnh chụp: "lúc vào tab không hiện luôn báo cáo mặc dù có siêu thị
// đã thực hiện, phải chuyển qua lại mới hiển thị tất cả các siêu thị"): TRƯỚC ĐÂY renderShelfReportTable()
// CHỈ được gọi SAU KHI `await` xong lượt gọi mạng tra Tồn Kho Hệ Thống ở trên — trên mạng chậm/di động,
// trong lúc chờ đó bảng vẫn TRỐNG TRƠN (kể cả khi DB.shelfRecords đã có sẵn đủ dữ liệu phía client, không
// cần chờ mạng), người dùng tưởng nhầm là không có báo cáo; đổi bộ lọc "Siêu Thị" ở dưới vô tình kích hoạt
// LẠI renderShelfReportTable() (qua data-op-change="renderShelfReportTable" của chính ô đó) nên mới thấy
// dữ liệu. Giờ gọi renderShelfReportTable() NGAY LẬP TỨC (hiện đúng các dòng ghi nhận đã có, cột "Tồn Kho
// Hệ Thống" tạm hiện "—" vì shelfReportSystemInventoryCache chưa có), rồi gọi LẠI 1 lần nữa sau khi có kết
// quả tra Tồn Kho Hệ Thống để tự cập nhật đúng cột đó — hàm renderShelfReportTable() thuần đọc lại state
// hiện tại (không có side-effect gì khác), gọi 2 lần an toàn tuyệt đối.
// Nút "🔄 Làm Mới": tải lại ghi nhận, tồn kho, số bán; giữ bộ lọc và khoảng ngày đang xem.
async function refreshShelfReportTab() {
  await refreshModuleScreen(document.getElementById('shelfReportRefreshBtn'), () => {
    if (activeVanHanhShelfSubTab !== 'REPORT') return; // đã sang tab khác trong lúc chờ
    loadShelfReportTab(true);
    if (shelfReportSalesRangeCache) loadShelfSalesQtyRange(shelfReportSalesRangeCache);
    moduleRefreshLastUpdatedLabel('shelfReportLastUpdated');
  });
}
// Tự cập nhật số bán khi đang mở "📊 Đối Chiếu"/"📑 Báo Cáo" (2 tab chỉ xem, vẽ lại không mất gì đang gõ).
// BRGMART đồng bộ 30 phút/lần nên 5 phút hỏi lại 1 lần là đủ.
const SHELF_SALES_AUTO_REFRESH_MS = 5 * 60 * 1000;
async function shelfSalesAutoRefreshTick() {
  if (document.hidden || !currentUser) return;
  const wrap = document.getElementById(activeVanHanhShelfSubTab === 'REPORT' ? 'vanHanhShelfReportWrap' : 'vanHanhShelfReconWrap');
  if (!['REPORT', 'RECON'].includes(activeVanHanhShelfSubTab) || !wrap || !wrap.offsetParent) return;
  if (activeVanHanhShelfSubTab === 'REPORT') { await loadShelfReportSalesQuantityToday(true); renderShelfReportTable(); }
  else { await loadShelfSalesQuantityForToday(true); renderShelfReconciliationTableFromCache(); }
}
setInterval(shelfSalesAutoRefreshTick, SHELF_SALES_AUTO_REFRESH_MS);
async function loadShelfReportTab(keepRange) {
  populateShelfReportStoreFilter();
  // Mỗi lần VÀO LẠI tab (không phải mỗi lần render) luôn reset về "hôm nay" — tránh hiểu lầm đang xem
  // nhầm khoảng ngày cũ từ lượt xem trước đó (12/2026).
  if (!keepRange) {
    shelfSalesQtyRangeSeq++;
    shelfReportSalesRangeCache = null;
    const salesQtyStatusEl = document.getElementById('shelfSalesQtyRangeStatus');
    if (salesQtyStatusEl) salesQtyStatusEl.textContent = '';
  }
  renderShelfReportTable();
  loadShelfReportSalesQuantityToday().then(renderShelfReportTable);
  loadShelfReportHistory();
  const isMulti = shelfReportIsMultiStore();
  // Cache-first (MỚI, 12/2026, theo yêu cầu người dùng — xem docs/kiem-ke-kiem-soat-offline.md "Báo Cáo —
  // Thêm Cache Offline Mới"): CHỈ áp dụng nhánh 1 siêu thị (nhánh "Tất cả siêu thị" hiếm khi cần xem lúc
  // đang đứng kho mất mạng — admin/quản lý xem tổng hợp thường ở văn phòng có mạng, giữ nguyên network-
  // only, ưu tiên thấp nhất theo đúng tài liệu đề xuất) — cache riêng key 'report' trong CÙNG object store
  // `systemInventory` (khác 'cache' của picker/Hạn Sử Dụng, 'recon' của Đối Chiếu — xem
  // cacheShelfSystemInventoryOffline()). TRƯỚC ĐÂY hoàn toàn không có dự phòng offline (chỉ cache RAM mất
  // khi tải lại trang) — mất mạng là cột "Tồn Kho Hệ Thống" trống trắng "—" toàn bộ.
  const cachedReportFirst = !isMulti ? getShelfSystemInventoryOfflineFallback('report') : null;
  if (cachedReportFirst) {
    const rowsMap = new Map();
    (cachedReportFirst.rows || []).forEach(r => { if (r.maHang) rowsMap.set(String(r.maHang), r.soLuongTon); });
    shelfReportSystemInventoryCache = { multi: false, maDiem: cachedReportFirst.maDiem, dept: getEffectiveShelfDept(), rows: rowsMap };
    renderShelfReportTable();
  }
  try {
    if (isMulti) {
      const res = await fetch('/api/shelf-stock/system-inventory/report-all');
      if (res.status === 401) return handleSessionExpired();
      if (res.ok) {
        const body = await res.json();
        const byDept = new Map();
        Object.entries(body.byDept || {}).forEach(([dept, rows]) => {
          const m = new Map();
          (Array.isArray(rows) ? rows : []).forEach(r => { if (r.maHang) m.set(String(r.maHang), r.soLuongTon); });
          byDept.set(dept, m);
        });
        shelfReportSystemInventoryCache = { multi: true, byDept };
      } else {
        shelfReportSystemInventoryCache = null;
      }
    } else {
      // Tồn Kho Hệ Thống CHO ĐÚNG 1 siêu thị của currentUser (server tự resolve maDiem theo
      // req.freshUser.dept, xem routes/shelfStock.js).
      const res = await shelfFetch('/api/shelf-stock/system-inventory?scope=recon');
      if (res.status === 401) return handleSessionExpired();
      if (res.ok) {
        const body = await res.json();
        const rows = new Map();
        (Array.isArray(body.rows) ? body.rows : []).forEach(r => { if (r.maHang) rows.set(String(r.maHang), r.soLuongTon); });
        shelfReportSystemInventoryCache = { multi: false, maDiem: body.maDiem, dept: getEffectiveShelfDept(), rows };
        cacheShelfSystemInventoryOffline(Array.isArray(body.rows) ? body.rows : [], body.capNhatLuc, body.maDiem, 'report');
      } else if (!cachedReportFirst) {
        shelfReportSystemInventoryCache = null;
      }
    }
  } catch (err) {
    // cachedReportFirst (nếu có) đã hiện sẵn ở trên — mất mạng thật không xoá sạch nữa như trước (khác
    // hẳn hành vi cũ luôn set null trong catch, kể cả khi đã có cache để dùng tạm).
    if (!cachedReportFirst) shelfReportSystemInventoryCache = null;
  }
  renderShelfReportTable();
}

// CHỌN NHIỀU (11/2026, theo yêu cầu người dùng "xem báo cáo nhiều siêu thị chọn") — ĐỔI từ SELECT đơn
// sang renderMultiSelectDropdown() dùng chung (core.js). Để trống (không chọn gì) = xem TẤT CẢ siêu thị,
// giữ ĐÚNG ngữ nghĩa "-- Tất cả siêu thị --" của SELECT cũ — xem shelfReportFilteredItems() bên dưới.
function populateShelfReportStoreFilter() {
  const wrap = document.getElementById('shelfReportStoreFilterWrap');
  const msEl = document.getElementById('shelfReportStoreFilterMultiSelect');
  const headerEl = document.getElementById('shelfReportHeader');
  if (!wrap || !msEl) return;
  const depts = [...new Set((DB.shelfRecords || []).map(r => r.dept).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
  // Chỉ hiện bộ lọc/cột Siêu Thị khi dữ liệu THỰC SỰ có nhiều hơn 1 siêu thị — nhân viên 1 siêu thị bình
  // thường sẽ luôn chỉ có đúng 1 dept trong DB.shelfRecords (đã lọc sẵn server-side), bộ lọc tự ẩn, KHÔNG
  // cần kiểm tra riêng quyền shelfReportView ở phía client (suy ra thẳng từ dữ liệu thật đang có).
  // 1 siêu thị nhưng không phải siêu thị đang đứng (được cấp xem thêm) cũng phải đi nhánh nhiều siêu thị, nếu không số bán/tồn kho lấy nhầm nơi.
  const isMulti = depts.length > 1 || (depts.length === 1 && depts[0] !== getEffectiveShelfDept());
  wrap.classList.toggle('hidden', !isMulti);
  if (headerEl) {
    headerEl.textContent = isMulti
      ? `📍 Đang xem báo cáo tổng hợp: ${depts.length} siêu thị (theo quyền "Xem Báo Cáo Kiểm Soát Hàng Hóa").`
      : `📍 Siêu Thị: ${getEffectiveShelfDept()}`;
  }
  if (!isMulti) return;
  // Giữ lại các lựa chọn CŨ vẫn còn hợp lệ (siêu thị bị đổi tên/mất giữa chừng tự rơi rụng, không giữ rác).
  const prevSelected = getMultiSelectValues('shelfReportStoreFilterMultiSelect').filter(d => depts.includes(d));
  renderMultiSelectDropdown('shelfReportStoreFilterMultiSelect', depts, prevSelected, {
    placeholder: '🔍 Tìm siêu thị để lọc báo cáo (để trống = xem tất cả)...',
    emptyText: 'Đang xem TẤT CẢ siêu thị.',
    onChange: () => { resetListPage('shelfReport'); renderShelfReportTable(); }
  });
}

function shelfReportIsMultiStore() {
  const wrap = document.getElementById('shelfReportStoreFilterWrap');
  return !!(wrap && !wrap.classList.contains('hidden'));
}
function shelfReportSysStockFor(r) {
  if (!shelfReportSystemInventoryCache || !r.maHang) return null;
  if (shelfReportSystemInventoryCache.multi) {
    const deptMap = shelfReportSystemInventoryCache.byDept.get(r.dept);
    return (deptMap && deptMap.has(String(r.maHang))) ? deptMap.get(String(r.maHang)) : null;
  }
  return (r.dept === shelfReportSystemInventoryCache.dept && shelfReportSystemInventoryCache.rows.has(String(r.maHang)))
    ? shelfReportSystemInventoryCache.rows.get(String(r.maHang))
    : null;
}
let shelfReportHistorySeq = 0;
async function loadShelfReportHistory() {
  const seq = ++shelfReportHistorySeq;
  const data = await fetchShelfSalesHistory(!shelfReportIsMultiStore());
  if (seq !== shelfReportHistorySeq) return;
  shelfReportHistoryCache = data ? { day: toShelfIsoDateOnly(new Date()), data } : null;
  renderShelfReportTable();
}
// Dòng ghi chú dưới bảng: vì sao cột 7/30 ngày trống, hoặc còn thiếu mấy ngày.
function renderShelfReportHistoryNote() {
  const el = document.getElementById('shelfReportHistoryNote');
  if (!el) return;
  const d = shelfReportHistoryCache && shelfReportHistoryCache.data;
  el.textContent = !d ? '⏳ Chưa có số bán các ngày trước: Còn Lại mới chỉ trừ số bán hôm nay.'
    : d.have29 < 29 ? `⏳ Mới lấy được số bán của ${d.have29}/29 ngày trước, hệ thống đang lấy tiếp. Bán 30 Ngày và Còn Lại có thể chưa đủ.` : '';
}
// Bán 7/30 ngày = các ngày trước (đọc từ CSDL) + hôm nay. Siêu thị chưa có số hôm nay thì chỉ cộng các ngày trước.
function shelfReportSalesOverDays(key) {
  const c = shelfReportHistoryCache;
  if (!c || c.day !== toShelfIsoDateOnly(new Date())) return new Map();
  const since = new Date();
  since.setDate(since.getDate() - (key === 's6' ? 6 : 29));
  const byDept = new Map(Object.entries(c.data.byDept).map(([dept, d]) => {
    const sum = new Map(Object.entries(d[key]));
    const today = shelfReportSalesQuantityCache && shelfReportSalesQuantityCache.byDept.get(dept);
    if (today) today.forEach((qty, code) => sum.set(code, Math.round(((sum.get(code) || 0) + (Number(qty) || 0)) * 1000) / 1000));
    return [dept, sum];
  }));
  return computeShelfReportSalesByRecordId(byDept, toShelfIsoDateOnly(since));
}
// Còn Lại từng dòng: Map(id → số còn lại). Có số các ngày trước thì vẫn tính được khi chưa có số hôm nay.
function shelfReportRemaining() {
  const out = new Map();
  const byDept = new Map();
  (DB.shelfRecords || []).forEach(r => { if (!byDept.has(r.dept)) byDept.set(r.dept, []); byDept.get(r.dept).push(r); });
  byDept.forEach((records, dept) => {
    const prior = shelfPriorSold(shelfReportHistoryCache, dept, records);
    const today = shelfReportSalesQuantityCache && shelfReportSalesQuantityCache.byDept.get(dept);
    if (!prior && !today) return;
    computeShelfSalesAllocationByRecordId(dept, today ? Object.fromEntries(today) : {}, undefined, prior, records)
      .forEach((v, id) => out.set(id, v.remainingToday));
  });
  return out;
}
// Số bán từng dòng cho 1 lượt vẽ bảng/xuất Excel. "Tổng Bán" chưa chọn khoảng ngày = trùng "Bán Hôm Nay".
function buildShelfReportSalesLookup() {
  const today = computeShelfReportSalesByRecordId(shelfReportSalesQuantityCache && shelfReportSalesQuantityCache.byDept, undefined, (dept, records) => shelfPriorSold(shelfReportHistoryCache, dept, records));
  const total = shelfReportSalesRangeCache
    ? computeShelfReportSalesByRecordId(shelfReportSalesRangeCache.byDept, shelfReportSalesRangeCache.dateFrom)
    : today;
  const d7 = shelfReportSalesOverDays('s6'), d30 = shelfReportSalesOverDays('s29'), left = shelfReportRemaining();
  const remaining = (r) => Number(r.quantity) > 0 && left.has(r.id) ? left.get(r.id) : null;
  return {
    d7: (r) => d7.has(r.id) ? d7.get(r.id) : null,
    d30: (r) => d30.has(r.id) ? d30.get(r.id) : null,
    remaining,
    sinceCount: (r) => { const n = remaining(r); return n === null ? null : Math.round((Number(r.quantity) - n) * 1000) / 1000; },
    recount: (r) => shelfNeedsRecount(r, remaining(r), shelfReportSysStockFor(r)),
    today: (r) => today.has(r.id) ? today.get(r.id) : null,
    total: (r) => total.has(r.id) ? total.get(r.id) : null
  };
}
// Mã hàng của dòng này có bán (hôm nay hoặc trong khoảng ngày đang xem) — tính theo MÃ, không theo dòng.
function shelfReportCodeHasSales(r, sales) {
  if (sales.today(r) || sales.total(r)) return true; // gồm dòng không có mã hàng nhưng đang giữ số bán
  if (!r.maHang) return false;
  return [shelfReportSalesQuantityCache, shelfReportSalesRangeCache].some(c => {
    const m = c && c.byDept.get(r.dept);
    return !!(m && Number(m.get(String(r.maHang))));
  });
}
// Bộ lọc theo từng trường (11/2026, theo yêu cầu người dùng — cùng đợt với Ghi Nhận/Hạn Sử Dụng/Ngưỡng
// Tồn/Đối Chiếu) — ĐỘC LẬP với bộ lọc Siêu Thị đã có sẵn (shelfReportStoreFilterMultiSelect), cả 2 cùng
// áp dụng chung trong shelfReportFilteredItems().
let shelfReportFieldFilters = { maHang: '', productName: '', shelfLocation: '', creator: '', status: '', soldOnly: false };
let _shelfReportFilterCollapsed = true;
function toggleShelfReportFilterPanel() {
  _shelfReportFilterCollapsed = !_shelfReportFilterCollapsed;
  const panel = document.getElementById('shelfReportFilterPanel');
  const btn = document.getElementById('btnToggleShelfReportFilter');
  if (panel) panel.classList.toggle('hidden', _shelfReportFilterCollapsed);
  if (btn) btn.textContent = _shelfReportFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function onShelfReportFilterChanged() {
  shelfReportFieldFilters = {
    maHang: document.getElementById('srpMaHang')?.value.trim() || '',
    productName: document.getElementById('srpProductName')?.value.trim() || '',
    shelfLocation: document.getElementById('srpShelfLocation')?.value.trim() || '',
    creator: document.getElementById('srpCreator')?.value.trim() || '',
    status: document.getElementById('srpStatus')?.value || '',
    soldOnly: !!document.getElementById('srpSoldOnly')?.checked
  };
  resetListPage('shelfReport');
  renderShelfReportTable();
}
function clearShelfReportFilters() {
  ['srpMaHang', 'srpProductName', 'srpShelfLocation', 'srpCreator'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  const statusEl = document.getElementById('srpStatus'); if (statusEl) statusEl.value = '';
  const soldOnlyEl = document.getElementById('srpSoldOnly'); if (soldOnlyEl) soldOnlyEl.checked = false;
  shelfReportFieldFilters = { maHang: '', productName: '', shelfLocation: '', creator: '', status: '', soldOnly: false };
  resetListPage('shelfReport');
  renderShelfReportTable();
}
function shelfReportRecordMatchesFieldFilters(r, sales) {
  const f = shelfReportFieldFilters;
  if (f.soldOnly && !shelfReportCodeHasSales(r, sales)) return false;
  if (!shelfFilterTextMatch(r.maHang, f.maHang)) return false;
  if (!shelfFilterTextMatch(r.productName, f.productName)) return false;
  if (!shelfFilterTextMatch(`${r.shelfLocationCode || ''} ${r.shelfLocationName || ''}`, f.shelfLocation)) return false;
  if (!shelfFilterTextMatch(r.creatorName, f.creator)) return false;
  if (f.status === 'soldout' && Number(r.quantity) > 0) return false;
  if (f.status === 'tracking' && Number(r.quantity) <= 0) return false;
  if (f.status === 'recount' && !sales.recount(r)) return false;
  return true;
}
function shelfReportFilteredItems(sales) {
  const isMulti = shelfReportIsMultiStore();
  // CHỌN NHIỀU (11/2026) — rỗng (chưa chọn gì) = xem TẤT CẢ, giữ ĐÚNG ngữ nghĩa "-- Tất cả siêu thị --"
  // của SELECT đơn cũ.
  const storeFilters = isMulti ? getMultiSelectValues('shelfReportStoreFilterMultiSelect') : [];
  return [...(DB.shelfRecords || [])]
    .filter(r => !storeFilters.length || storeFilters.includes(r.dept))
    .filter(r => shelfReportRecordMatchesFieldFilters(r, sales))
    .sort((a, b) => b.id - a.id);
}

function renderShelfReportTable() {
  const tbody = document.getElementById('shelfReportBody');
  const thead = document.getElementById('shelfReportTableHead');
  if (!tbody || !thead) return;
  // Cột "Siêu Thị" (11/2026, theo yêu cầu người dùng "báo cáo này cho tôi thêm cột siêu thị") — LUÔN
  // hiện, KHÔNG còn điều kiện theo shelfReportIsMultiStore() nữa (trước đây chỉ hiện khi dữ liệu có từ
  // 2 siêu thị trở lên) — để biết chắc chắn đang xem đúng siêu thị nào ở MỌI lúc, đặc biệt hữu ích khi
  // dùng quyền "🔑 Được Chọn Siêu Thị Bất Kỳ" (shelfAnyStoreAccess). CHỈ đổi ở tab "📑 Báo Cáo" này — bộ
  // lọc "Siêu Thị" (shelfReportStoreFilterWrap) + dòng header "📍 Đang xem báo cáo tổng hợp..." vẫn GIỮ
  // NGUYÊN điều kiện multi-store cũ (populateShelfReportStoreFilter()), không đụng tới.
  const totalSalesColLabel = shelfReportSalesRangeCache
    ? `(${formatDateVN(shelfReportSalesRangeCache.dateFrom)} - ${formatDateVN(shelfReportSalesRangeCache.dateTo)})`
    : '(hôm nay)';
  thead.innerHTML = `
    <th class="border p-2">Siêu Thị</th>
    <th class="border p-2">Mã Hàng</th>
    <th class="border p-2">Tên Hàng</th>
    <th class="border p-2">Quầy Kệ</th>
    <th class="border p-2">Số Lượng</th>
    <th class="border p-2">Bán Hôm Nay</th>
    <th class="border p-2" id="shelfReportTotalSalesColHeader">Tổng Bán<br><span class="font-normal text-[10px] text-gray-400">${totalSalesColLabel}</span></th>
    <th class="border p-2">TB Bán/Ngày</th>
    <th class="border p-2">Bán 7 Ngày</th>
    <th class="border p-2">Bán 30 Ngày</th>
    <th class="border p-2">Bán Từ Lúc Đếm</th>
    <th class="border p-2">Còn Lại<br><span class="font-normal text-[10px] text-gray-400">(ước tính)</span></th>
    <th class="border p-2">Trạng Thái</th>
    <th class="border p-2">Hạn Sử Dụng</th>
    <th class="border p-2">Tồn Kho Hệ Thống</th>
    <th class="border p-2">Người Ghi Nhận</th>
    <th class="border p-2">Cập Nhật Lúc</th>
    <th class="border p-2 max-w-[110px]">Người Cập Nhật Gần Nhất</th>`;
  const isMulti = shelfReportIsMultiStore();
  const storeFilters = isMulti ? getMultiSelectValues('shelfReportStoreFilterMultiSelect') : [];
  const allInScope = [...(DB.shelfRecords || [])].filter(r => !storeFilters.length || storeFilters.includes(r.dept));
  const distinct = (fn) => [...new Set(allInScope.map(fn).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
  sddSetOptions('srpMaHangDropdown', distinct(r => r.maHang));
  sddSetOptions('srpProductNameDropdown', distinct(r => r.productName));
  sddSetOptions('srpShelfLocationDropdown', distinct(r => `${r.shelfLocationCode || ''} ${r.shelfLocationName || ''}`.trim()));
  sddSetOptions('srpCreatorDropdown', distinct(r => r.creatorName));
  const sales = buildShelfReportSalesLookup();
  const filteredItems = shelfReportFilteredItems(sales);
  renderShelfReportHistoryNote();
  const colCount = 18;
  const dayCount = (shelfReportSalesRangeCache && shelfReportSalesRangeCache.dayCount) || 1;
  const paginationEl = document.getElementById('paginationContainer_shelfReport');
  if (paginationEl) paginationEl.innerHTML = buildPaginationBoxHTML('shelfReport', 'renderShelfReportTable');
  const items = paginateList('shelfReport', filteredItems, 'renderShelfReportTable', 'dòng');
  tbody.innerHTML = items.length ? items.map(r => {
    const soldOut = Number(r.quantity) <= 0;
    const statusBadge = soldOut
      ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-200 text-gray-600">⚪ Đã bán hết</span>`
      : sales.recount(r) ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700 whitespace-nowrap">⚠️ Cần đếm lại</span>`
      : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-700 whitespace-nowrap">🟢 Đang theo dõi</span>`;
    const sysStock = shelfReportSysStockFor(r);
    const salesQtyToday = sales.today(r);
    const totalSold = sales.total(r);
    const avgPerDay = totalSold === null ? null : Math.round((Number(totalSold) / dayCount) * 10) / 10;
    const remaining = sales.remaining(r);
    const numCell = (n) => `<td class="p-2 text-right">${n === null ? '—' : escapeHtml(String(n))}</td>`;
    return `
    <tr class="border-b ${soldOut ? 'opacity-60' : ''}">
      <td class="p-2">${escapeHtml(r.dept || '')}</td>
      <td class="p-2">${escapeHtml(r.maHang || '')}</td>
      <td class="p-2">${escapeHtml(r.productName || '')}</td>
      <td class="p-2">${escapeHtml(r.shelfLocationCode || '')} — ${escapeHtml(r.shelfLocationName || '')}</td>
      <td class="p-2 text-right">${escapeHtml(String(r.quantity ?? ''))}</td>
      <td class="p-2 text-right">${salesQtyToday === null ? '—' : escapeHtml(String(salesQtyToday))}</td>
      <td class="p-2 text-right">${totalSold === null ? '—' : escapeHtml(String(totalSold))}</td>
      <td class="p-2 text-right">${avgPerDay === null ? '—' : escapeHtml(String(avgPerDay))}</td>
      ${numCell(sales.d7(r))}${numCell(sales.d30(r))}${numCell(sales.sinceCount(r))}
      <td class="p-2 text-right font-semibold ${remaining !== null && remaining <= 0 ? 'text-red-700' : ''}">${remaining === null ? '—' : escapeHtml(String(remaining))}</td>
      <td class="p-2">${statusBadge}</td>
      <td class="p-2">${escapeHtml(r.expiryDate ? formatDateVN(toShelfIsoDateOnly(new Date(r.expiryDate))) : '')}</td>
      <td class="p-2 text-right">${sysStock === null ? '—' : escapeHtml(String(sysStock))}</td>
      <td class="p-2">${escapeHtml(r.creatorName || '')}</td>
      <td class="p-2 text-gray-500">${escapeHtml(r.createdAt || '')}</td>
      <td class="p-2">${renderShelfRecordLastEditedCell(r)}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="${colCount}" class="p-3 text-center text-gray-400">${allInScope.length ? 'Không có ghi nhận khớp bộ lọc' : 'Chưa có ghi nhận nào'}</td></tr>`;
}

function exportShelfReportExcel() {
  const sales = buildShelfReportSalesLookup();
  const items = shelfReportFilteredItems(sales);
  // Cột "Siêu Thị" LUÔN xuất ra Excel (khớp đúng bảng trên màn hình — xem chú thích tại
  // renderShelfReportTable()), không còn điều kiện theo shelfReportIsMultiStore() nữa.
  const columns = [
    { header: 'Siêu Thị', key: 'dept', width: 20 },
    { header: 'Mã Hàng', key: 'maHang', width: 14 },
    { header: 'Mã Vạch', key: 'maVach', width: 18 },
    { header: 'Tên Hàng', key: 'productName', width: 30 },
    { header: 'Quầy Kệ', key: 'shelfLocation', width: 22 },
    { header: 'Số Lượng', key: 'quantity', width: 10 },
    { header: 'Bán Hôm Nay', key: 'salesQtyToday', width: 14 },
    { header: shelfReportSalesRangeCache ? `Tổng Bán (${formatDateVN(shelfReportSalesRangeCache.dateFrom)} - ${formatDateVN(shelfReportSalesRangeCache.dateTo)})` : 'Tổng Bán (hôm nay)', key: 'totalSold', width: 22 },
    { header: 'TB Bán/Ngày', key: 'avgPerDay', width: 14 },
    { header: 'Bán 7 Ngày', key: 'sold7', width: 12 },
    { header: 'Bán 30 Ngày', key: 'sold30', width: 12 },
    { header: 'Bán Từ Lúc Đếm', key: 'soldSinceCount', width: 16 },
    { header: 'Còn Lại (ước tính)', key: 'remaining', width: 18 },
    { header: 'Trạng Thái', key: 'status', width: 16 },
    { header: 'Hạn Sử Dụng', key: 'expiryDate', width: 14 },
    { header: 'Tồn Kho Hệ Thống', key: 'sysStock', width: 16 },
    { header: 'Người Ghi Nhận', key: 'creatorName', width: 20 },
    { header: 'Cập Nhật Lúc', key: 'createdAt', width: 18 },
    { header: 'Người Cập Nhật Gần Nhất', key: 'lastEditedByName', width: 20 },
    { header: 'Cập Nhật Gần Nhất Lúc', key: 'lastEditedAt', width: 18 }
  ];
  const dayCount = (shelfReportSalesRangeCache && shelfReportSalesRangeCache.dayCount) || 1;
  const dataRows = items.map(r => {
    const sysStock = shelfReportSysStockFor(r);
    const salesQtyToday = sales.today(r);
    const totalSold = sales.total(r);
    const avgPerDay = totalSold === null ? null : Math.round((Number(totalSold) / dayCount) * 10) / 10;
    return {
      dept: r.dept || '', maHang: r.maHang || '', maVach: r.maVach || '', productName: r.productName || '',
      shelfLocation: `${r.shelfLocationCode || ''} — ${r.shelfLocationName || ''}`,
      quantity: Number(r.quantity) || 0,
      salesQtyToday: salesQtyToday === null ? '' : salesQtyToday,
      totalSold: totalSold === null ? '' : totalSold,
      avgPerDay: avgPerDay === null ? '' : avgPerDay,
      sold7: sales.d7(r) ?? '', sold30: sales.d30(r) ?? '', soldSinceCount: sales.sinceCount(r) ?? '', remaining: sales.remaining(r) ?? '',
      status: Number(r.quantity) <= 0 ? 'Đã bán hết' : sales.recount(r) ? 'Cần đếm lại' : 'Đang theo dõi',
      expiryDate: r.expiryDate ? formatDateVN(toShelfIsoDateOnly(new Date(r.expiryDate))) : '',
      sysStock: sysStock === null ? '' : sysStock,
      creatorName: r.creatorName || '', createdAt: r.createdAt || '',
      lastEditedByName: r.lastEditedByName || '', lastEditedAt: r.lastEditedAt || ''
    };
  });
  downloadXlsxFromServer(`BaoCaoKiemSoatHangHoa_${new Date().toISOString().slice(0, 10)}.xlsx`, 'BaoCao', columns, dataRows);
}
// previewShelfRecordQuantityIncrease(payload) — CHỈ dùng để CẢNH BÁO TRƯỚC khi gửi (11/2026, theo yêu
// cầu người dùng: "SL mới CAO HƠN lần ghi nhận trước của ĐÚNG lô này" thường là do GÕ NHẦM giữ nguyên Hạn
// Sử Dụng của lô CŨ trong khi thực ra đang nhập 1 lô hàng MỚI — phải sửa lại Hạn Sử Dụng, không phải cộng
// dồn/ghi đè nhầm vào lô cũ). Tự đọc DB.shelfRecords ĐÃ CÓ SẴN phía client (dữ liệu dùng để vẽ danh sách,
// không cần round-trip riêng) để DỰ ĐOÁN lô sẽ bị khớp — mô phỏng LẠI đúng predicate
// findMatchingActiveShelfRecord() ở lib/shelfRecordUpsert.js (dept+shelfLocationId+(maHang HOẶC
// maVach)+expiryDate NGUYÊN VĂN+quantity>0). Đây CHỈ là dự đoán KHÔNG CHÍNH THỨC dựa trên cache phía
// client (có thể cũ hơn server vài giây) — server vẫn là NGUỒN THẬT DUY NHẤT quyết định khớp lô nào khi
// lưu thật (route /records/upsert tự tính lại từ đầu, không tin gì từ bước cảnh báo này); dự đoán sai (lệch
// cache hiếm gặp) chỉ ảnh hưởng tới việc CÓ hiện cảnh báo hay không, không ảnh hưởng tới tính đúng của dữ
// liệu lưu thật. CHỈ áp dụng cho form Ghi Nhận chính (submitShelfRecord()) — nút tắt "💾 Cập Nhật" không
// qua đây (hành động trực tiếp người dùng đã chủ động chọn đúng 1 dòng cụ thể, không phải khớp ẩn).
function previewShelfRecordQuantityIncrease(payload) {
  let expiryIso = '';
  if (payload.expiryDate) {
    const d = new Date(payload.expiryDate);
    if (Number.isNaN(d.getTime())) return null;
    expiryIso = d.toISOString();
  }
  const match = (DB.shelfRecords || []).find(r => {
    if (!r || r.dept !== getEffectiveShelfDept() || r.shelfLocationId !== payload.shelfLocationId) return false;
    if (!(Number(r.quantity) > 0)) return false;
    const matchesCode = (payload.maHang && r.maHang === payload.maHang) || (payload.maVach && r.maVach === payload.maVach);
    if (!matchesCode) return false;
    return String(r.expiryDate || '') === String(expiryIso || '');
  });
  if (!match) return null;
  const oldQuantity = Number(match.quantity) || 0;
  if (!(Number(payload.quantity) > oldQuantity)) return null;
  return { oldQuantity, expiryIso };
}
async function submitShelfRecord(e) {
  e.preventDefault();
  if (!canCreateShelfRecordClient(currentUser)) return alert('⛔ Bạn không có quyền ghi nhận trên kệ!');
  const shelfLocationId = document.getElementById('srShelfLocationId').value;
  if (!shelfLocationId) return alert('Vui lòng chọn đúng quầy kệ từ danh sách gợi ý (gõ mã hoặc tên để tìm)!');
  const productName = document.getElementById('srProductName').value.trim();
  if (!productName) return alert('Vui lòng nhập Tên Sản Phẩm!');
  const maVach = document.getElementById('srSku').value.trim();
  const quantity = Number(document.getElementById('srQuantity').value);
  if (!Number.isFinite(quantity) || quantity < 0) return alert('Số lượng không hợp lệ (phải là số không âm)!');
  const expiryDate = document.getElementById('srExpiryDate').value;
  const note = document.getElementById('srNote').value.trim();

  let customData;
  try {
    customData = await collectDynamicFieldsData('SHELF_RECORD');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  // Phần E (offline-first, 11/2026): shelfLocationCode/Name lấy sẵn từ effectiveShelfLocations() (có
  // thể là bản cache offline) để hiện NGAY trong danh sách dù chưa gửi lên được server — server vẫn tự
  // tra lại/ghi đè đúng giá trị thật của NÓ khi đồng bộ thành công (xem extraValidate shelfRecords).
  const matchedLocation = effectiveShelfLocations().find(s => s.id === Number(shelfLocationId));
  const clientRecordId = (window.crypto?.randomUUID ? window.crypto.randomUUID()
    : `cr_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  // maHang/maVach (bổ sung sau khi có tài liệu API Tồn Kho, 11/2026, thiết kế lại khi API bổ sung maVach
  // ở bản 1.3) — CẢ 2 optional, độc lập, gõ tay/picker/camera-tự-khớp đều hợp lệ — xem chú thích đầy đủ
  // tại matchShelfSystemInventoryByMaVach()/applyShelfBarcodeMatch() phía trên.
  const maHang = document.getElementById('srMaHang').value.trim();
  const payload = { shelfLocationId: Number(shelfLocationId), productName, maVach, quantity, expiryDate, note, customData, clientRecordId, maHang };

  // Cảnh báo "SL mới CAO HƠN lần trước của ĐÚNG lô này" (11/2026) — xem previewShelfRecordQuantityIncrease()
  // phía trên. SL thấp hơn/bằng lần trước (trường hợp thường gặp: bán dần) lưu luôn, không hỏi gì thêm.
  const increasePreview = previewShelfRecordQuantityIncrease(payload);
  if (increasePreview) {
    const expiryLabel = increasePreview.expiryIso ? new Date(increasePreview.expiryIso).toLocaleDateString('vi-VN') : '(không có)';
    const confirmed = confirm(
      `⚠️ Số lượng vừa nhập (${quantity}) cao hơn lần ghi nhận trước (${increasePreview.oldQuantity}) của lô cùng Hạn Sử Dụng này (${expiryLabel}).\n\n` +
      `Nếu đây là lô hàng MỚI (hạn sử dụng khác), vui lòng Hủy rồi kiểm tra lại đúng Hạn Sử Dụng.\n` +
      `Nếu chắc chắn đây là cùng lô (nhập bổ sung thêm hàng), bấm Xác Nhận để tiếp tục.`
    );
    if (!confirmed) return;
  }

  if (navigator.onLine) {
    try {
      // POST /records/upsert (KHÔNG phải callCreateAction('shelfRecords',...) nữa, 11/2026 — "Ghi Nhận
      // Theo Lô": cùng Quầy Kệ + Mã Hàng/Mã Vạch + Hạn Sử Dụng với 1 dòng ĐANG theo dõi -> ghi đè số
      // lượng, không cộng dồn; khác Hạn Sử Dụng -> lô mới. clientRecordId KHÔNG cần ở đây (chỉ hàng đợi
      // offline mới cần dedupe theo nó — xem lib/shelfRecordUpsert.js).
      const res = await shelfFetch('/api/shelf-stock/records/upsert', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      });
      if (res.status === 401) { // hết phiên: trang sẽ tải lại, giữ ghi nhận này để tự gửi sau khi đăng nhập lại
        const saved = await queueShelfRecordOffline(payload, matchedLocation, shelfStoreOverrideDept);
        return handleSessionExpired(offlineKeptMessage(saved, `ghi nhận "${productName}", SL ${quantity}`));
      }
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Không thể lưu ghi nhận');
      if (result.wasUpdate) {
        const idx = DB.shelfRecords.findIndex(r => r.id === result.item.id);
        if (idx !== -1) DB.shelfRecords[idx] = result.item; else DB.shelfRecords.unshift(result.item);
      } else {
        DB.shelfRecords.unshift(result.item);
      }
      logSystemAction('SHELF_RECORD', result.wasUpdate ? 'UPDATE' : 'CREATE',
        `${result.wasUpdate ? 'Cập nhật' : 'Ghi nhận'} trên kệ [${result.item.shelfLocationCode} - ${productName}, SL ${quantity}]`, 'SUCCESS', '');
      alert(result.wasUpdate ? '✅ Đã CẬP NHẬT số lượng lô đang theo dõi (cùng Quầy Kệ/Mã Hàng/Hạn Sử Dụng)!' : '✅ Đã lưu ghi nhận trên kệ (lô mới)!');
      document.getElementById('srForm').reset();
      document.getElementById('srShelfLocationId').value = '';
      setShelfMaHangMatchNote('', false);
      renderShelfRecordRecentList();
      return;
    } catch (err) {
      // Lỗi THẬT từ server (validate/quyền...) — KHÔNG lưu offline, báo lỗi rõ như cũ. Chỉ lỗi MẠNG
      // (fetch tự throw TypeError "Failed to fetch"/"NetworkError", không phải lỗi server trả về) mới
      // rơi xuống nhánh lưu offline bên dưới — phân biệt bằng callCreateAction() luôn throw Error có
      // .message LẤY TỪ body.error khi server CÓ trả lời (dù lỗi), chỉ throw lỗi fetch gốc khi KHÔNG
      // kết nối được. TypeError là loại duy nhất fetch() tự ném khi mất mạng/DNS lỗi.
      if (!(err instanceof TypeError)) return alert(`⛔ ${err.message}`);
      // rơi tiếp xuống nhánh lưu offline.
    }
  }
  // shelfAnyStoreAccess (11/2026, theo yêu cầu người dùng — "nếu theo đúng logic offline thì tôi vẫn lưu
  // được, sau đó tự đồng bộ ngược lên"): TRƯỚC ĐÂY chặn hẳn lưu tạm khi đang chọn siêu thị khác (sợ đồng
  // bộ lại gán NHẦM sang siêu thị thật của mình) — nay queueShelfRecordOffline() CHỤP LẠI đúng siêu thị
  // đang chọn tạm (shelfStoreOverrideDept) ngay lúc này, trySyncPendingShelfRecords() gửi lại kèm ĐÚNG
  // header override đó khi có mạng lại (server re-check quyền/tính hợp lệ MỖI LẦN, không tin suông giá
  // trị cũ — xem getShelfEffectiveUserFromReq()) — không còn cần chặn nữa.
  await queueShelfRecordOffline(payload, matchedLocation, shelfStoreOverrideDept);
  alert(shelfStoreOverrideDept
    ? `🔌 Đang offline — đã lưu tạm trên máy cho siêu thị "${shelfStoreOverrideDept}", sẽ tự đồng bộ khi có mạng lại.`
    : '🔌 Đang offline — đã lưu tạm trên máy, sẽ tự đồng bộ khi có mạng lại.');
  document.getElementById('srForm').reset();
  document.getElementById('srShelfLocationId').value = '';
  setShelfMaHangMatchNote('', false);
  renderShelfRecordRecentList();
}
// Danh sách ghi nhận gần đây CỦA ĐÚNG siêu thị mình (DB.shelfRecords đã được server lọc đúng dept —
// xem lib/recordViewScope.js) — sắp theo id giảm dần (id = Date.now() lúc tạo, tương đương thời gian).
// Phần E (offline-first): gộp thêm các bản ghi CÒN TRONG HÀNG ĐỢI offline (shelfOfflinePendingCache,
// chưa có `id` thật) lên ĐẦU danh sách kèm badge "Chưa đồng bộ" — refreshShelfOfflineUi() giữ biến này
// luôn khớp với IndexedDB.
let editingShelfRecordId = null;
function enterShelfRecordEditMode(id) {
  editingShelfRecordId = Number(id);
  renderShelfRecordRecentList();
  renderShelfExpiryGroups();
}
function cancelShelfRecordEdit() {
  editingShelfRecordId = null;
  renderShelfRecordRecentList();
  renderShelfExpiryGroups();
}
// Dùng CHUNG cho Sửa / Bán Hết / Cập Nhật nhanh — cả 3 đều chỉ PATCH field quantity/expiryDate/note qua ĐÚNG 1 route
// (routes/shelfStock.js). Tự cập nhật DB.shelfRecords + render lại CẢ 2 bảng (Ghi Nhận gần đây + Hạn Sử
// Dụng, vì cùng 1 nguồn dữ liệu) sau khi lưu thành công.
async function patchShelfRecordCore(id, body, successMsg) {
  try {
    const res = await shelfFetch(`/api/shelf-stock/records/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    if (res.status === 401) return handleSessionExpired();
    const resBody = await res.json().catch(() => ({}));
    if (!res.ok) { alert(`⛔ ${resBody.error || 'Không thể lưu thay đổi'}`); return false; }
    const idx = DB.shelfRecords.findIndex(r => r.id === id);
    if (idx !== -1) DB.shelfRecords[idx] = resBody.item;
    logSystemAction('SHELF_RECORD', 'UPDATE', `${successMsg} [${resBody.item.shelfLocationCode} - ${resBody.item.productName}]`, 'SUCCESS', '');
    return true;
  } catch (err) { alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); return false; }
}
async function saveShelfRecordEdit(id, source) {
  const numId = Number(id);
  // source ('recent'/'expiry') PHẢI khớp đúng bảng đã vẽ ô Sửa này — Ghi Nhận gần đây VÀ Hạn Sử Dụng
  // cùng hiện hàng của CÙNG 1 bản ghi (DB.shelfRecords) đồng thời trong DOM (tab kia chỉ ẩn bằng class
  // `hidden`, không gỡ khỏi DOM), nên id phần tử phải gắn thêm tiền tố nguồn để không trùng nhau — xem
  // chú thích đầy đủ tại renderShelfRecordEditRow()/renderShelfRecordActionsCell(). Thiếu source ở đây
  // (hoặc sai nguồn) sẽ đọc nhầm/không tìm thấy input của bảng KHÁC — đúng lỗi thật đã xảy ra (sửa từ tab
  // Hạn Sử Dụng không lưu được gì, Cập Nhật nhanh báo lỗi sai) trước khi sửa.
  const prefix = source === 'expiry' ? 'expiry' : 'recent';
  const quantityRaw = document.getElementById(`srEditQuantity_${prefix}_${numId}`).value;
  // Ô trống KHÔNG được âm thầm coi là 0 (Number('') === 0, đúng lỗi thật đã xảy ra: bỏ trống rồi bấm Lưu
  // sẽ "Bán Hết" dòng mà không ai cố ý) — phải phân biệt rõ "để trống" (lỗi nhập liệu) với "gõ số 0" (cố
  // ý đánh dấu hết hàng, đã có nút ✅ Bán Hết riêng cho việc đó).
  if (String(quantityRaw).trim() === '') return alert('Vui lòng nhập Số Lượng!');
  const quantity = Number(quantityRaw);
  if (!Number.isFinite(quantity) || quantity < 0) return alert('Số lượng không hợp lệ (phải là số không âm)!');
  const expiryDate = document.getElementById(`srEditExpiryDate_${prefix}_${numId}`).value;
  const note = document.getElementById(`srEditNote_${prefix}_${numId}`).value.trim();
  const ok = await patchShelfRecordCore(numId, { quantity, expiryDate, note }, 'Sửa ghi nhận trên kệ');
  if (!ok) return;
  editingShelfRecordId = null;
  renderShelfRecordRecentList();
  renderShelfExpiryGroups();
}
async function deleteShelfRecordClient(id) {
  if (!confirm('Xóa hẳn dòng ghi nhận này? Không khôi phục lại được.')) return;
  const numId = Number(id);
  try {
    const res = await shelfFetch(`/api/shelf-stock/records/${numId}`, { method: 'DELETE' });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không thể xóa'}`);
    const idx = DB.shelfRecords.findIndex(r => r.id === numId);
    const removed = idx !== -1 ? DB.shelfRecords[idx] : null;
    if (idx !== -1) DB.shelfRecords.splice(idx, 1);
    logSystemAction('SHELF_RECORD', 'DELETE', `Xóa ghi nhận trên kệ [${removed?.shelfLocationCode || ''} - ${removed?.productName || ''}]`, 'SUCCESS', '');
  } catch (err) { return alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
  renderShelfRecordRecentList();
  renderShelfExpiryGroups();
}
// "✅ Bán Hết" — set quantity=0 thẳng, dòng chuyển "Ngừng theo dõi" (vẫn lưu lịch sử, chỉ ẩn khỏi Hạn Sử
// Dụng mặc định — xem renderShelfExpiryGroups()). Nhập lô mới sau này (dù cùng Mã Hàng/Quầy Kệ) sẽ tạo
// dòng MỚI tinh (không "hồi sinh" dòng đã về 0 — xem findMatchingActiveShelfRecord() lib/shelfRecordUpsert.js).
async function markShelfRecordSoldOut(id) {
  if (!confirm('Đánh dấu ĐÃ BÁN HẾT? Số lượng sẽ về 0 và dòng này dừng theo dõi (vẫn giữ lại lịch sử).')) return;
  const ok = await patchShelfRecordCore(Number(id), { quantity: 0 }, 'Bán hết — dừng theo dõi');
  if (ok) { renderShelfRecordRecentList(); renderShelfExpiryGroups(); }
}
// Ô "SL hiện tại" + nút "💾 Cập Nhật" — phiên bản TẮT NHANH (1 field) của "✏️ Sửa", cùng ngữ nghĩa SET
// THẲNG quantity = số người dùng vừa đếm trên kệ (giống hệt quét lại ĐÚNG lô này với số lượng mới), KHÔNG
// phải trừ đi số đã bán (đã đổi theo yêu cầu người dùng — bản trước là "SL đã bán"/"➖ Trừ" trừ tương đối,
// giờ bỏ hẳn hướng trừ để khỏi phải tự tính nhẩm "còn lại bao nhiêu"). 2 thiết bị cùng Cập Nhật gần như
// đồng thời -> ai gửi SAU thắng (last-write-wins), CÙNG rủi ro chấp nhận được như "✏️ Sửa" vốn đã có sẵn
// (set thẳng không có hiệu ứng dồn/cộng dồn như trừ, nên không cần cơ chế atomic ở server cho riêng nút
// này). source ('recent'/'expiry') — xem chú thích tại saveShelfRecordEdit(), cùng lý do phải phân biệt ô
// input theo bảng nào đã vẽ ra nút Cập Nhật này.
async function quickUpdateShelfRecordQuantity(id, source) {
  const numId = Number(id);
  const prefix = source === 'expiry' ? 'expiry' : 'recent';
  const input = document.getElementById(`srQuickQty_${prefix}_${numId}`);
  const quantity = Number(input?.value);
  if (String(input?.value ?? '').trim() === '' || !Number.isFinite(quantity) || quantity < 0) {
    return alert('Vui lòng nhập Số Lượng hiện tại (phải là số không âm)!');
  }
  const ok = await patchShelfRecordCore(numId, { quantity }, `Cập nhật SL hiện tại = ${quantity}`);
  if (ok) { if (input) input.value = ''; renderShelfRecordRecentList(); renderShelfExpiryGroups(); }
}
// Cột "Người Cập Nhật Gần Nhất" dùng CHUNG cho cả 3 bảng (Ghi Nhận gần đây/Hạn Sử Dụng/Báo Cáo, 11/2026,
// theo yêu cầu người dùng NGAY SAU KHI mở quyền Sửa/Xóa/Cập Nhật/Bán Hết cho shelfRecordCreate — "lưu lại
// ai là người ghi nhận [cập nhật gần nhất]") — khác hẳn "Người Ghi Nhận"/creatorName (người TẠO ĐẦU TIÊN,
// bất biến): field lastEditedBy/lastEditedByName/lastEditedAt (lib/shelfStockEdit.js
// applyShelfRecordEdit()) chỉ có giá trị SAU LẦN Sửa/Cập Nhật/Bán Hết ĐẦU TIÊN — rỗng/"—" nếu chưa ai
// từng sửa (kể cả chính người tạo).
// max-w + break-words (11/2026, theo yêu cầu người dùng "cho responsive fit desktop và mobile") — tên
// dài (VD "Nhân Viên Ghi Nhận Rất Dài Tên") trước đây không bị giới hạn chiều rộng, tự kéo dãn CẢ CỘT lẫn
// NGUYÊN BẢNG rộng thêm — trên mobile (bảng đã có overflow-x-auto, chỉ cuộn ngang được, không tự thu nhỏ
// chữ) khiến người dùng phải cuộn ngang XA HƠN mới thấy hết các cột còn lại (Thao Tác...). Giới hạn 1 cột
// NÀY xuống tối đa 110px + tự xuống dòng (break-words) — không đụng CSS chung của bảng (vẫn
// overflow-x-auto như cũ) — để tên dài xuống dòng thay vì kéo rộng cả bảng, giữ bảng gọn hơn trên MỌI
// kích thước màn hình.
function renderShelfRecordLastEditedCell(r) {
  if (!r.lastEditedByName) return '<span class="text-gray-400 italic">—</span>';
  return `<div class="max-w-[110px] break-words">${escapeHtml(r.lastEditedByName)}<div class="text-[10px] text-gray-400">${escapeHtml(r.lastEditedAt || '')}</div></div>`;
}
// Cụm nút Thao Tác dùng CHUNG cho cả 2 bảng (Ghi Nhận gần đây + Hạn Sử Dụng) — tách riêng để không lặp
// HTML 2 nơi. r.quantity<=0 (đã bán hết) chỉ còn Xóa (không còn gì để Sửa/Bán Hết/Cập Nhật thêm nữa).
// THAM SỐ source ('recent'/'expiry', BẮT BUỘC truyền đúng theo bảng gọi hàm này) — 2 bảng cùng vẽ hàng
// của CÙNG 1 bản ghi ĐỒNG THỜI trong DOM (tab không active chỉ bị ẩn bằng class `hidden`, KHÔNG gỡ khỏi
// DOM), nên id phần tử theo r.id KHÔNG đủ duy nhất — phải có thêm tiền tố nguồn, nếu không
// document.getElementById() sẽ luôn trả về phần tử của bảng đứng TRƯỚC trong HTML bất kể người dùng đang
// thao tác ở bảng nào (lỗi thật đã xảy ra: Sửa/Cập Nhật từ tab Hạn Sử Dụng âm thầm đọc/ghi nhầm input ẩn
// của Ghi Nhận gần đây — xem lib/shelfRecordUpsert.js phần ghi chú liên quan + báo cáo rà soát độc lập).
function renderShelfRecordActionsCell(r, source) {
  if (!canCreateShelfRecordClient(currentUser)) return '';
  // Dòng của SIÊU THỊ KHÁC (chỉ hiện được khi đang xem qua Quản Lý Vùng/shelfReportView — xem
  // lib/recordViewScope.js canViewShelfScopedItem()) — server LUÔN 403 nếu bấm Sửa/Xóa/Bán Hết/Cập Nhật dòng
  // không thuộc đúng siêu thị mình (đã có sẵn, xem lib/shelfStockEdit.js), nhưng để UI không mời bấm 1
  // nút CHẮC CHẮN sẽ lỗi, ẩn hẳn cụm nút này cho dòng khác siêu thị — người xem chéo chỉ ĐỌC được, không
  // thao tác được từ xa.
  if (r.dept !== getEffectiveShelfDept()) return '<span class="text-gray-400 italic text-[11px]">(siêu thị khác)</span>';
  const prefix = source === 'expiry' ? 'expiry' : 'recent';
  if (Number(r.quantity) <= 0) {
    return `<button type="button" data-op="deleteShelfRecordClient" data-arg0="${r.id}" class="text-red-600 hover:underline">🗑️ Xóa</button>`;
  }
  return `
    <div class="flex flex-wrap items-center gap-1">
      <button type="button" data-op="enterShelfRecordEditMode" data-arg0="${r.id}" class="text-blue-600 hover:underline">✏️ Sửa</button>
      <button type="button" data-op="deleteShelfRecordClient" data-arg0="${r.id}" class="text-red-600 hover:underline">🗑️ Xóa</button>
      <span class="inline-flex items-center gap-1 border rounded px-1 py-0.5 bg-gray-50">
        <input type="number" min="0" id="srQuickQty_${prefix}_${r.id}" placeholder="SL hiện tại" class="w-24 border rounded px-1 py-0.5 text-[11px]">
        <button type="button" data-op="quickUpdateShelfRecordQuantity" data-arg0="${r.id}" data-arg1="${source || 'recent'}" class="text-amber-700 font-bold text-[11px]">💾 Cập Nhật</button>
      </span>
      <button type="button" data-op="markShelfRecordSoldOut" data-arg0="${r.id}" class="text-gray-600 font-bold text-[11px] border rounded px-1.5 py-0.5 bg-gray-50 hover:bg-gray-100">✅ Bán Hết</button>
    </div>`;
}
function renderShelfRecordEditRow(r, colspanBefore, colspanAfter, source) {
  const prefix = source === 'expiry' ? 'expiry' : 'recent';
  return `
    <tr class="border-b bg-cyan-50">
      <td class="p-2 font-semibold" colspan="${colspanBefore}">${escapeHtml(r.shelfLocationCode || '')} — ${escapeHtml(r.productName || '')}</td>
      <td class="p-2"><input type="number" min="0" id="srEditQuantity_${prefix}_${r.id}" value="${escapeHtml(String(r.quantity ?? 0))}" class="w-20 border p-1 rounded"></td>
      <td class="p-2"><input type="date" id="srEditExpiryDate_${prefix}_${r.id}" value="${r.expiryDate ? escapeHtml(new Date(r.expiryDate).toISOString().slice(0, 10)) : ''}" class="w-full border p-1 rounded"></td>
      <td class="p-2" colspan="${colspanAfter}">
        <input id="srEditNote_${prefix}_${r.id}" value="${escapeHtml(r.note || '')}" placeholder="Ghi chú" class="w-full border p-1 rounded mb-1">
        <button type="button" data-op="saveShelfRecordEdit" data-arg0="${r.id}" data-arg1="${source || 'recent'}" class="text-cyan-700 font-bold hover:underline mr-2">💾 Lưu</button>
        <button type="button" data-op="cancelShelfRecordEdit" class="text-gray-500 hover:underline">Hủy</button>
      </td>
    </tr>`;
}
// ===== Bộ lọc 3 bảng Kiểm Soát Hàng Hóa (11/2026, theo yêu cầu người dùng kèm 3 ảnh chụp: "20 ghi nhận
// gần nhất"/"⏰ Hạn Sử Dụng"/"🗄️ Quầy Kệ" đều cần bộ lọc tìm kiếm, thu gọn/mở ra được, trường lọc khác
// nhau theo ĐÚNG cột đã có sẵn ở từng bảng) — mỗi bảng 1 khối state/hàm riêng (KHÔNG dùng chung 1
// framework lọc tổng quát vì 3 bảng có tập trường hoàn toàn khác nhau), nhưng dùng CHUNG 1 hàm so khớp
// văn bản shelfFilterTextMatch() (không dấu + không phân biệt hoa/thường, cùng cách stripVnDiacritics()
// đã dùng cho sdd*/renderMultiSelectDropdown()) để nhất quán.
function shelfFilterTextMatch(haystack, needle) {
  if (!needle) return true;
  if (!haystack) return false;
  return stripVnDiacritics(String(haystack).toLowerCase()).includes(stripVnDiacritics(String(needle).toLowerCase()));
}
// --- Bộ lọc "📷 Ghi Nhận" (20 ghi nhận gần nhất): Mã Hàng/Mã Vạch/Tên Sản Phẩm/Người Cập Nhật Gần Nhất
// (text) + Số Lượng (khoảng từ-đến). Mặc định ẨN (thu gọn) — bấm "🔍 Hiện Bộ Lọc" để mở. Có lọc ĐANG áp
// dụng -> bỏ giới hạn "chỉ 20 dòng gần nhất" (người dùng đang CHỦ ĐỘNG tìm 1 dòng cụ thể, có thể cũ hơn
// 20 dòng gần nhất) — không lọc thì vẫn giữ nguyên hành vi cũ (20 dòng mới nhất).
let shelfRecordRecentFilters = { shelfLocation: '', maHang: '', maVach: '', productName: '', editor: '', qtyMin: '', qtyMax: '' };
let _shelfRecordRecentFilterCollapsed = true;
function applyShelfRecordRecentFilterPanelState() {
  const panel = document.getElementById('shelfRecordRecentFilterPanel');
  const btn = document.getElementById('btnToggleShelfRecordRecentFilter');
  if (!panel) return;
  panel.classList.toggle('hidden', _shelfRecordRecentFilterCollapsed);
  if (btn) btn.textContent = _shelfRecordRecentFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleShelfRecordRecentFilterPanel() {
  _shelfRecordRecentFilterCollapsed = !_shelfRecordRecentFilterCollapsed;
  applyShelfRecordRecentFilterPanelState();
}
function onShelfRecordRecentFilterChanged() {
  shelfRecordRecentFilters = {
    shelfLocation: document.getElementById('srfShelfLocation')?.value.trim() || '',
    maHang: document.getElementById('srfMaHang')?.value.trim() || '',
    maVach: document.getElementById('srfMaVach')?.value.trim() || '',
    productName: document.getElementById('srfProductName')?.value.trim() || '',
    editor: document.getElementById('srfEditor')?.value.trim() || '',
    qtyMin: document.getElementById('srfQtyMin')?.value ?? '',
    qtyMax: document.getElementById('srfQtyMax')?.value ?? ''
  };
  resetListPage('shelfRecordRecent'); // lọc mới -> luôn về trang 1, tránh đứng ở trang rỗng
  renderShelfRecordRecentList();
}
function clearShelfRecordRecentFilters() {
  ['srfShelfLocation', 'srfMaHang', 'srfMaVach', 'srfProductName', 'srfEditor', 'srfQtyMin', 'srfQtyMax'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  shelfRecordRecentFilters = { shelfLocation: '', maHang: '', maVach: '', productName: '', editor: '', qtyMin: '', qtyMax: '' };
  resetListPage('shelfRecordRecent');
  renderShelfRecordRecentList();
}
function shelfRecordRecentHasActiveFilter() {
  const f = shelfRecordRecentFilters;
  return !!(f.shelfLocation || f.maHang || f.maVach || f.productName || f.editor || f.qtyMin !== '' || f.qtyMax !== '');
}
// ĐỔI QUYẾT ĐỊNH (11/2026, theo yêu cầu TRỰC TIẾP của người dùng: "cho phép ghi nhận ko giới hạn và bạn
// phân trang giúp mình" — nhận ra "20 ghi nhận gần nhất" khiến Báo Cáo luôn hiện nhiều dòng hơn, không
// tìm được ghi nhận cũ hơn 20 dòng gần nhất): bỏ hẳn giới hạn cứng "chỉ 20 dòng" — trả về TOÀN BỘ danh
// sách đã lọc, PHÂN TRANG qua paginateList()/buildPaginationBoxHTML() dùng chung (core.js, cùng khuôn
// mọi module danh sách khác — Đăng Ký Xe, Hợp Đồng...) ngay tại renderShelfRecordRecentList() bên dưới.
// populateShelfFilterSuggestions(prefix, records) — nạp gợi ý CHO CẢ 5 ô tìm-kiếm-gõ-chọn dùng chung
// giữa 2 màn Ghi Nhận (prefix "srf") và Hạn Sử Dụng (prefix "sef") (11/2026, theo yêu cầu người dùng —
// "đối chiếu báo cáo, ghi nhận và ngưỡng tồn... nếu có thông tin trường bên dưới thì nó như là kiểu lọc
// có thông tin, tìm kiếm là gợi ý"). Nguồn dữ liệu là TOÀN BỘ bản ghi hiện có của ĐÚNG siêu thị mình
// (KHÔNG lọc theo filter hiện tại), đúng khuôn slfCategoryDropdown đã có sẵn trước đó.
// LƯU Ý QUAN TRỌNG: nhãn gợi ý Quầy Kệ PHẢI khớp CHÍNH XÁC định dạng nối khoảng trắng dùng ở
// shelfRecordRecentFilteredItems()/shelfExpiryRecordMatchesFilters() (`${code} ${name}`), KHÔNG dùng
// gạch ngang "—" như cột hiển thị ở bảng (renderShelfRecordRecentList()) — nếu dùng sai định dạng, bấm
// chọn 1 gợi ý sẽ khiến ô lọc không còn khớp lại ĐÚNG giá trị vừa chọn (lọc ra rỗng ngay sau khi chọn).
function populateShelfFilterSuggestions(prefix, records) {
  const distinct = (fn) => [...new Set(records.map(fn).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
  sddSetOptions(`${prefix}ShelfLocationDropdown`, distinct(r => `${r.shelfLocationCode || ''} ${r.shelfLocationName || ''}`.trim()));
  sddSetOptions(`${prefix}MaHangDropdown`, distinct(r => r.maHang));
  sddSetOptions(`${prefix}MaVachDropdown`, distinct(r => r.maVach));
  sddSetOptions(`${prefix}ProductNameDropdown`, distinct(r => r.productName));
  sddSetOptions(`${prefix}EditorDropdown`, distinct(r => r.lastEditedByName));
}
function shelfRecordRecentFilteredItems() {
  const f = shelfRecordRecentFilters;
  let items = shelfItemsForOwnStore(DB.shelfRecords).sort((a, b) => b.id - a.id);
  if (!shelfRecordRecentHasActiveFilter()) return items;
  return items.filter(r => {
    if (!shelfFilterTextMatch(`${r.shelfLocationCode || ''} ${r.shelfLocationName || ''}`, f.shelfLocation)) return false;
    if (!shelfFilterTextMatch(r.maHang, f.maHang)) return false;
    if (!shelfFilterTextMatch(r.maVach, f.maVach)) return false;
    if (!shelfFilterTextMatch(r.productName, f.productName)) return false;
    if (!shelfFilterTextMatch(r.lastEditedByName, f.editor)) return false;
    const qty = Number(r.quantity) || 0;
    if (f.qtyMin !== '' && qty < Number(f.qtyMin)) return false;
    if (f.qtyMax !== '' && qty > Number(f.qtyMax)) return false;
    return true;
  });
}
async function removeShelfPendingRecordFromUI(clientRecordId) {
  if (!confirm('Xoá ghi nhận này khỏi hàng đợi? (Sẽ KHÔNG gửi lên máy chủ nữa)')) return;
  const db = await openShelfOfflineDb().catch(() => null);
  if (db) await shelfOfflineTx(db, 'pendingRecords', 'readwrite', s => s.delete(clientRecordId));
  shelfOfflinePendingCache = shelfOfflinePendingCache.filter(p => p.clientRecordId !== clientRecordId);
  renderShelfRecordRecentList();
}
function renderShelfRecordRecentList() {
  const tbody = document.getElementById('vhShelfRecordRecentBody');
  if (!tbody) return;
  const pendingRows = (shelfOfflinePendingCache || []).map(rec => `
    <tr class="border-b bg-amber-50">
      <td class="p-2">${escapeHtml(rec.shelfLocationLabel || '')}${rec.storeOverrideDept ? `<div class="text-[10px] text-amber-700 font-normal">Sẽ đồng bộ về: ${escapeHtml(rec.storeOverrideDept)}</div>` : ''}</td>
      <td class="p-2">${escapeHtml(rec.payload.productName || '')}</td>
      <td class="p-2">${escapeHtml(rec.payload.maVach || '')}</td>
      <td class="p-2">${escapeHtml(rec.payload.maHang || '')}</td>
      <td class="p-2 text-right">${escapeHtml(String(rec.payload.quantity ?? ''))}</td>
      <td class="p-2 text-gray-400 italic">—</td>
      <td class="p-2 text-gray-400 italic">—</td>
      <td class="p-2 text-gray-400 italic">—</td>
      <td class="p-2">${escapeHtml(rec.payload.expiryDate ? new Date(rec.payload.expiryDate).toLocaleDateString('vi-VN') : '')}</td>
      <td class="p-2">${rec.lastError
        ? `<span class="text-[11px] font-bold text-red-600">⚠️ Bị từ chối: ${escapeHtml(rec.lastError)}</span> <button type="button" data-op="removeShelfPendingRecordFromUI" data-arg0="${escapeHtml(rec.clientRecordId)}" class="text-xs underline">Xoá khỏi hàng đợi</button>`
        : '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700">🔌 Chưa đồng bộ</span>'}</td>
      <td class="p-2 text-gray-400 italic">—</td>
      <td class="p-2 text-gray-400 italic">—</td>
      <td class="p-2 text-gray-400 italic">—</td>
    </tr>`).join('');
  populateShelfFilterSuggestions('srf', shelfItemsForOwnStore(DB.shelfRecords));
  const filteredItems = shelfRecordRecentFilteredItems();
  const paginationEl = document.getElementById('paginationContainer_shelfRecordRecent');
  if (paginationEl) paginationEl.innerHTML = buildPaginationBoxHTML('shelfRecordRecent', 'renderShelfRecordRecentList');
  const items = paginateList('shelfRecordRecent', filteredItems, 'renderShelfRecordRecentList', 'ghi nhận');
  const fefoAllocation = computeShelfSalesAllocationByRecordId(getEffectiveShelfDept(), shelfSalesQuantityCache && shelfSalesQuantityCache.byMaHang, undefined, shelfPriorSold(shelfOwnHistoryCache, getEffectiveShelfDept()));
  const activeRecordRange = shelfTotalSalesRangeForCurrentDept(shelfRecordTotalSalesRange, 'shelfRecordTotalSalesColHeader');
  const fefoTotalAllocation = computeShelfSalesAllocationByRecordId(getEffectiveShelfDept(), activeRecordRange ? activeRecordRange.byMaHang : (shelfSalesQuantityCache && shelfSalesQuantityCache.byMaHang), activeRecordRange && activeRecordRange.dateFrom);
  const rows = items.map(r => {
    if (editingShelfRecordId === r.id) return renderShelfRecordEditRow(r, 4, 7, 'recent');
    const soldOutBadge = Number(r.quantity) <= 0 ? ' <span class="text-[10px] text-gray-400 italic">(đã bán hết)</span>' : '';
    const alloc = fefoAllocation.get(r.id);
    const soldTodayCell = alloc ? `<span class="text-gray-700">${escapeHtml(String(alloc.soldToday))}</span>` : '<span class="text-gray-400 italic">—</span>';
    const remainingTodayCell = alloc ? `<span class="font-semibold ${alloc.remainingToday <= 0 ? 'text-red-700' : 'text-gray-700'}">${escapeHtml(String(alloc.remainingToday))}</span>` : '<span class="text-gray-400 italic">—</span>';
    const recountNote = shelfNeedsRecount(r, alloc ? alloc.remainingToday : null, findSystemInventoryQtyForProduct(r.maHang, r.maVach))
      ? '<div class="text-[10px] font-bold text-amber-700 whitespace-nowrap">⚠️ Cần đếm lại</div>' : '';
    const totalAlloc = fefoTotalAllocation.get(r.id);
    const totalSoldCell = totalAlloc ? `<span class="text-gray-700">${escapeHtml(String(totalAlloc.soldToday))}</span>` : '<span class="text-gray-400 italic">—</span>';
    return `
    <tr class="border-b ${Number(r.quantity) <= 0 ? 'opacity-60' : ''}">
      <td class="p-2">${escapeHtml(r.shelfLocationCode || '')} — ${escapeHtml(r.shelfLocationName || '')}</td>
      <td class="p-2">${escapeHtml(r.productName || '')}</td>
      <td class="p-2">${escapeHtml(r.maVach || '')}</td>
      <td class="p-2">${escapeHtml(r.maHang || '')}</td>
      <td class="p-2 text-right">${escapeHtml(String(r.quantity ?? ''))}${soldOutBadge}</td>
      <td class="p-2 text-right">${soldTodayCell}</td>
      <td class="p-2 text-right">${totalSoldCell}</td>
      <td class="p-2 text-right">${remainingTodayCell}${recountNote}</td>
      <td class="p-2">${escapeHtml(r.expiryDate ? new Date(r.expiryDate).toLocaleDateString('vi-VN') : '')}</td>
      <td class="p-2 text-gray-500">${escapeHtml(r.createdAt || '')}</td>
      <td class="p-2">${escapeHtml(r.creatorName || '')}</td>
      <td class="p-2">${renderShelfRecordLastEditedCell(r)}</td>
      <td class="p-2">${renderShelfRecordActionsCell(r, 'recent')}</td>
    </tr>`;
  }).join('');
  tbody.innerHTML = (pendingRows + rows) || `<tr><td colspan="13" class="p-3 text-center text-gray-400">Chưa có ghi nhận nào</td></tr>`;
  updateShelfOfflineQueueBanner();
}
// Banner "🔌 N bản ghi đang chờ đồng bộ" phía trên form Ghi Nhận — chỉ hiện khi hàng đợi offline
// (shelfOfflinePendingCache) KHÔNG rỗng, đếm THẬT từ IndexedDB (không phải số tĩnh).
function updateShelfOfflineQueueBanner() {
  const el = document.getElementById('shelfOfflineQueueBanner');
  if (!el) return;
  const n = (shelfOfflinePendingCache || []).length;
  el.textContent = [n ? `🔌 ${n} bản ghi đang chờ đồng bộ — sẽ tự gửi lên khi có mạng lại.` : '', offlineOthersNote()].filter(Boolean).join(' ');
  el.classList.toggle('hidden', !el.textContent);
}

// ===== "🗄️ Quầy Kệ" — danh mục quầy kệ CỦA ĐÚNG siêu thị mình. Bổ sung sau Phase 1 MVP (11/2026): Sửa
// (name/category/active) qua PATCH /api/shelf-stock/locations/:id (code/dept bất biến) + Nhập/Xuất
// Excel. =====
async function submitShelfLocation(e) {
  e.preventDefault();
  if (!canManageShelfLocationsClient(currentUser)) return alert('⛔ Bạn không có quyền quản lý Danh Mục Quầy Kệ!');
  const shelfCode = document.getElementById('slCode').value.trim();
  if (!shelfCode) return alert('Vui lòng nhập Mã Quầy Kệ!');
  const name = document.getElementById('slName').value.trim();
  if (!name) return alert('Vui lòng nhập Tên Quầy Kệ!');
  const category = document.getElementById('slCategory').value.trim();
  const payload = { shelfCode, name, category };
  let newItem;
  try {
    const result = await callCreateAction('shelfLocations', payload);
    newItem = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.shelfLocations.unshift(newItem);
  logSystemAction('SHELF_LOCATION', 'CREATE', `Thêm quầy kệ [${newItem.code} - ${name}]`, 'SUCCESS', newItem.code);
  alert('✅ Đã thêm quầy kệ!');
  document.getElementById('slForm').reset();
  renderShelfLocationsList();
  populateShelfLocationPicker();
  cacheShelfLocationsOffline(); // Phần E — giữ cache offline khớp ngay khi vừa thêm quầy kệ lúc còn mạng.
}
let editingShelfLocationId = null;
function enterShelfLocationEditMode(id) {
  editingShelfLocationId = Number(id);
  renderShelfLocationsList();
}
function cancelShelfLocationEdit() {
  editingShelfLocationId = null;
  renderShelfLocationsList();
}
async function saveShelfLocationEdit(id) {
  const numId = Number(id);
  // Mã Quầy Kệ SỬA ĐƯỢC (11/2026, theo yêu cầu người dùng "cho tôi sửa cả mã kệ") — an toàn với ghi nhận
  // CŨ vì shelfRecords tham chiếu qua shelfLocationId (số, không đụng), xem chú thích đầy đủ tại
  // applyShelfLocationEdit() (lib/shelfStockEdit.js).
  const code = document.getElementById(`slEditCode_${numId}`).value.trim();
  if (!code) return alert('Vui lòng nhập Mã Quầy Kệ!');
  const name = document.getElementById(`slEditName_${numId}`).value.trim();
  if (!name) return alert('Vui lòng nhập Tên Quầy Kệ!');
  const category = document.getElementById(`slEditCategory_${numId}`).value.trim();
  const active = document.getElementById(`slEditActive_${numId}`).checked;
  try {
    const res = await shelfFetch(`/api/shelf-stock/locations/${numId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, name, category, active })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không thể lưu thay đổi'}`);
    const idx = DB.shelfLocations.findIndex(s => s.id === numId);
    if (idx !== -1) DB.shelfLocations[idx] = body.item;
    logSystemAction('SHELF_LOCATION', 'UPDATE', `Sửa quầy kệ [${body.item.code} - ${name}]`, 'SUCCESS', body.item.code);
  } catch (err) { return alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
  editingShelfLocationId = null;
  renderShelfLocationsList();
  populateShelfLocationPicker();
  cacheShelfLocationsOffline(); // Phần E — giữ cache offline khớp ngay khi vừa sửa quầy kệ lúc còn mạng.
}
// deleteShelfLocationClick() (11/2026, theo yêu cầu người dùng "thêm nút xóa nữa để tôi xóa hẳn đi") —
// XOÁ VĨNH VIỄN khỏi danh mục (khác hẳn tích "Ngừng dùng" chỉ ẩn khỏi danh sách chọn ở Ghi Nhận, vẫn giữ
// trong danh mục) — KHÔNG hoàn tác được. An toàn với lịch sử ghi nhận CŨ (xem chú thích đầy đủ tại
// applyShelfLocationEdit()/route DELETE /locations/:id) — chỉ không còn chọn được quầy kệ này cho ghi
// nhận MỚI nữa, đúng ý "xoá hẳn khỏi danh mục".
async function deleteShelfLocationClick(id) {
  const numId = Number(id);
  const item = DB.shelfLocations.find(s => s.id === numId);
  if (!item) return;
  if (!confirm(`⚠️ Xoá VĨNH VIỄN quầy kệ "${item.code} — ${item.name}" khỏi danh mục?\n\nLịch sử ghi nhận CŨ trên kệ này vẫn được giữ nguyên (không mất dữ liệu), nhưng sẽ KHÔNG còn chọn được quầy kệ này để ghi nhận MỚI nữa. Hành động KHÔNG hoàn tác được.`)) return;
  try {
    const res = await shelfFetch(`/api/shelf-stock/locations/${numId}`, { method: 'DELETE' });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không thể xoá'}`);
  } catch (err) { return alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
  const idx = DB.shelfLocations.findIndex(s => s.id === numId);
  if (idx !== -1) DB.shelfLocations.splice(idx, 1);
  logSystemAction('SHELF_LOCATION', 'DELETE', `Xoá vĩnh viễn quầy kệ [${item.code} - ${item.name}]`, 'SUCCESS', item.code);
  alert('✅ Đã xoá quầy kệ khỏi danh mục.');
  renderShelfLocationsList();
  populateShelfLocationPicker();
  cacheShelfLocationsOffline();
}
// --- Bộ lọc "🗄️ Quầy Kệ": Mã Quầy Kệ/Tên Quầy Kệ/Ngành Hàng (text) + Trạng Thái (danh sách), đúng khuôn
// 2 bộ lọc ở trên nhưng đổi trường theo ĐÚNG cột đã có ở bảng này.
let shelfLocationFilters = { code: '', name: '', category: '', active: '' };
let _shelfLocationFilterCollapsed = true;
function applyShelfLocationFilterPanelState() {
  const panel = document.getElementById('shelfLocationFilterPanel');
  const btn = document.getElementById('btnToggleShelfLocationFilter');
  if (!panel) return;
  panel.classList.toggle('hidden', _shelfLocationFilterCollapsed);
  if (btn) btn.textContent = _shelfLocationFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleShelfLocationFilterPanel() {
  _shelfLocationFilterCollapsed = !_shelfLocationFilterCollapsed;
  applyShelfLocationFilterPanelState();
}
function onShelfLocationFilterChanged() {
  shelfLocationFilters = {
    code: document.getElementById('slfCode')?.value.trim() || '',
    name: document.getElementById('slfName')?.value.trim() || '',
    category: document.getElementById('slfCategory')?.value.trim() || '',
    active: document.getElementById('slfActive')?.value || ''
  };
  resetListPage('shelfLocation');
  renderShelfLocationsList();
}
function clearShelfLocationFilters() {
  ['slfCode', 'slfName', 'slfCategory', 'slfActive'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  shelfLocationFilters = { code: '', name: '', category: '', active: '' };
  resetListPage('shelfLocation');
  renderShelfLocationsList();
}
function shelfLocationFilteredItems() {
  const f = shelfLocationFilters;
  return shelfItemsForOwnStore(DB.shelfLocations).filter(s => {
    if (!shelfFilterTextMatch(s.code, f.code)) return false;
    if (!shelfFilterTextMatch(s.name, f.name)) return false;
    if (!shelfFilterTextMatch(s.category, f.category)) return false;
    if (f.active === 'ACTIVE' && s.active === false) return false;
    if (f.active === 'INACTIVE' && s.active !== false) return false;
    return true;
  }).sort((a, b) => a.code.localeCompare(b.code));
}
function renderShelfLocationsList() {
  const tbody = document.getElementById('vhShelfLocationsBody');
  if (!tbody) return;
  const canManage = canManageShelfLocationsClient(currentUser);
  // Ngành Hàng là ô tìm-kiếm-gõ-chọn (sdd*, theo quy tắc chuẩn CLAUDE.md — KHÔNG dùng <datalist> native) —
  // nạp lại gợi ý mỗi lần render để luôn khớp đúng các ngành hàng ĐANG có ở siêu thị mình (không cố định).
  sddSetOptions('slfCategoryDropdown', [...new Set(shelfItemsForOwnStore(DB.shelfLocations).map(s => s.category).filter(Boolean))].sort());
  const filteredItems = shelfLocationFilteredItems();
  const paginationEl = document.getElementById('paginationContainer_shelfLocation');
  if (paginationEl) paginationEl.innerHTML = buildPaginationBoxHTML('shelfLocation', 'renderShelfLocationsList');
  const items = paginateList('shelfLocation', filteredItems, 'renderShelfLocationsList', 'quầy kệ');
  tbody.innerHTML = items.length ? items.map(s => {
    if (canManage && editingShelfLocationId === s.id) {
      return `
    <tr class="border-b bg-cyan-50">
      <td class="p-2"><input id="slEditCode_${s.id}" value="${escapeHtml(s.code)}" class="w-full border p-1 rounded font-semibold"></td>
      <td class="p-2"><input id="slEditName_${s.id}" value="${escapeHtml(s.name)}" class="w-full border p-1 rounded"></td>
      <td class="p-2"><input id="slEditCategory_${s.id}" value="${escapeHtml(s.category || '')}" class="w-full border p-1 rounded"></td>
      <td class="p-2"><label class="inline-flex items-center gap-1"><input type="checkbox" id="slEditActive_${s.id}" ${s.active !== false ? 'checked' : ''}> Đang dùng</label></td>
      <td class="p-2 whitespace-nowrap">
        <button type="button" data-op="saveShelfLocationEdit" data-arg0="${s.id}" class="text-cyan-700 font-bold hover:underline mr-2">💾 Lưu</button>
        <button type="button" data-op="cancelShelfLocationEdit" class="text-gray-500 hover:underline">Hủy</button>
      </td>
    </tr>`;
    }
    const badge = s.active !== false
      ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-700">Đang dùng</span>`
      : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-600">Ngừng dùng</span>`;
    return `
    <tr class="border-b">
      <td class="p-2 font-semibold">${escapeHtml(s.code)}</td>
      <td class="p-2">${escapeHtml(s.name)}</td>
      <td class="p-2 text-gray-500">${escapeHtml(s.category || '')}</td>
      <td class="p-2">${badge}</td>
      <td class="p-2 whitespace-nowrap">${canManage ? `<button type="button" data-op="enterShelfLocationEditMode" data-arg0="${s.id}" class="text-gray-500 hover:underline mr-2">Sửa</button><button type="button" data-op="deleteShelfLocationClick" data-arg0="${s.id}" class="text-red-600 hover:underline">🗑️ Xoá</button>` : ''}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="5" class="p-3 text-center text-gray-400">${shelfItemsForOwnStore(DB.shelfLocations).length ? 'Không có quầy kệ nào khớp bộ lọc' : 'Chưa khai báo quầy kệ nào'}</td></tr>`;
}
function exportShelfLocationsExcel() {
  const items = shelfLocationFilteredItems();
  if (!items.length) return alert('Chưa có quầy kệ nào để xuất.');
  const columns = [
    { header: 'Mã Quầy Kệ', key: 'code', width: 20 }, { header: 'Tên Quầy Kệ', key: 'name', width: 32 },
    { header: 'Ngành Hàng', key: 'category', width: 24 }, { header: 'Trạng Thái', key: 'statusLabel', width: 16 }
  ];
  const rows = items.map(s => ({ code: s.code, name: s.name, category: s.category || '', statusLabel: s.active !== false ? 'Đang dùng' : 'Ngừng dùng' }));
  downloadXlsxFromServer('Danh_Sach_Quay_Ke.xlsx', 'Danh Sách Quầy Kệ', columns, rows);
}

// ===== Nhập Excel Quầy Kệ — đọc/xem trước qua routes/shelfStock.js (chỉ đọc, KHÔNG ghi), client tự lọc
// dòng "isNew" rồi gọi callCreateAction('shelfLocations', ...) cho TỪNG dòng (tái dùng dup-check/
// forceOwnDept đã có ở lib/createValidation.js) — KHÔNG có route "confirm add hàng loạt" riêng. =====
let shelfLocationImportPreviewItems = [];
async function openShelfLocationImportModal() {
  document.getElementById('slImportFile').value = '';
  document.getElementById('slImportPreviewWrap').classList.add('hidden');
  shelfLocationImportPreviewItems = [];
  document.getElementById('slImportModal').classList.remove('hidden');
}
function closeShelfLocationImportModal() {
  document.getElementById('slImportModal').classList.add('hidden');
}
async function parseShelfLocationImportFile() {
  const fileInput = document.getElementById('slImportFile');
  if (!fileInput.files.length) return alert('Vui lòng chọn file Excel/CSV!');
  const formData = new FormData();
  formData.append('file', fileInput.files[0]);
  try {
    const res = await shelfFetch('/api/shelf-stock/locations/parse-import', { method: 'POST', body: formData });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không đọc được file'}`);
    shelfLocationImportPreviewItems = body.items || [];
    // canPickAnyStore (12/2026) — chỉ server/route mới biết CHẮC quyền này (canPickAnyStoreUser() ở
    // routes/shelfStock.js), client dùng lại ĐÚNG giá trị server trả về thay vì tự suy đoán lại từ
    // currentUser.perms, để cột "Siêu Thị" ở bảng xem trước chỉ hiện khi file THỰC SỰ có đọc cột đó.
    const showDeptCol = !!body.canPickAnyStore;
    document.getElementById('slImportDeptHeaderCell')?.classList.toggle('hidden', !showDeptCol);
    const tbody = document.getElementById('slImportPreviewBody');
    tbody.innerHTML = shelfLocationImportPreviewItems.map((it) => {
      let statusCell;
      if (it.deptInvalid) {
        statusCell = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700">⛔ Siêu thị không hợp lệ</span>`;
      } else if (it.isNew) {
        statusCell = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-700">Mới</span>`;
      } else {
        statusCell = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-600">Đã có — bỏ qua</span>`;
      }
      const deptCell = showDeptCol ? `<td class="p-1.5 text-gray-500${it.deptInvalid ? ' text-red-600 font-semibold' : ''}">${escapeHtml(it.dept || '')}</td>` : '';
      return `
      <tr class="border-b">
        <td class="p-1.5">${escapeHtml(it.code)}</td>
        <td class="p-1.5">${escapeHtml(it.name)}</td>
        <td class="p-1.5 text-gray-500">${escapeHtml(it.category || '')}</td>
        ${deptCell}
        <td class="p-1.5">${statusCell}</td>
      </tr>`;
    }).join('') || `<tr><td colspan="${showDeptCol ? 5 : 4}" class="p-3 text-center text-gray-400">Không có dòng nào</td></tr>`;
    document.getElementById('slImportPreviewWrap').classList.remove('hidden');
  } catch (err) { alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
}
async function confirmShelfLocationImport() {
  const newItems = shelfLocationImportPreviewItems.filter(it => it.isNew && !it.deptInvalid);
  if (!newItems.length) return alert('Không có dòng mới nào để thêm.');
  // Nhập nhiều siêu thị 1 lần (12/2026) — mỗi dòng "mới" tạm đổi shelfStoreOverrideDept đúng bằng siêu
  // thị CỦA DÒNG ĐÓ (it.dept, chỉ có khi server đã xác nhận canPickAnyStoreUser() và khớp danh mục) ngay
  // trước khi gọi callCreateAction(), rồi LUÔN trả lại giá trị gốc ở finally — callCreateAction() tự đọc
  // lại header X-Shelf-Store-Override qua getShelfStoreOverrideHeaderValue() (xem core.js), tái dùng
  // NGUYÊN cơ chế "Được Chọn Siêu Thị Bất Kỳ" đã có, không mở đường bypass mới nào ở phía server. Dòng
  // không có it.dept (người không có quyền này) giữ nguyên hành vi cũ — không đổi override, tạo đúng
  // siêu thị đang chọn như trước giờ.
  const originalOverrideDept = shelfStoreOverrideDept;
  let added = 0, failed = 0;
  try {
    for (const it of newItems) {
      try {
        if (it.dept) shelfStoreOverrideDept = it.dept;
        const result = await callCreateAction('shelfLocations', { shelfCode: it.code, name: it.name, category: it.category });
        DB.shelfLocations.unshift(result.item); // shelfItemsForOwnStore() tự lọc lại theo dept lúc hiển thị
        added++;
      } catch (err) { failed++; }
    }
  } finally {
    shelfStoreOverrideDept = originalOverrideDept;
  }
  logSystemAction('SHELF_LOCATION', 'IMPORT', `Nhập Excel quầy kệ — thêm ${added}/${newItems.length} dòng`, failed ? 'WARNING' : 'SUCCESS', '');
  alert(failed ? `✅ Đã thêm ${added} quầy kệ, ${failed} dòng lỗi (có thể do trùng mã).` : `✅ Đã thêm ${added} quầy kệ!`);
  closeShelfLocationImportModal();
  renderShelfLocationsList();
  populateShelfLocationPicker();
  cacheShelfLocationsOffline(); // Phần E — giữ cache offline khớp ngay sau khi nhập Excel lúc còn mạng.
}

// ===== "⏰ Hạn Sử Dụng" — lọc DB.shelfRecords (đã có hạn sử dụng) thành 3 nhóm theo hạn, tính phía
// client từ dữ liệu đã tải. Mặc định CHỈ hiện dòng còn theo dõi (quantity>0) — "Ngừng theo dõi" (đã bán
// hết) chỉ hiện khi tick "Hiện cả dòng đã bán hết" (#vhShelfExpiryShowSoldOut). Bổ sung 11/2026: cột
// "Tồn Kho Hệ Thống" đối chiếu TỔNG số lượng đang theo dõi CỦA CÙNG 1 MÃ HÀNG (gộp mọi lô/hạn sử dụng
// khác nhau — KHÔNG so riêng từng dòng, vì 1 dòng lô luôn ít hơn tổng tồn kho nên so riêng sẽ gần như
// luôn "an toàn" giả, không phát hiện được lệch thật) với tồn kho thật từ API đối tác (shelfSystemInventoryCache).
// KHÔNG liên quan/không đổi gì logic Ngưỡng Tồn (jobs/shelfStockThresholdAlert.js) — 2 tính năng tách
// bạch hoàn toàn theo đúng yêu cầu người dùng. =====
const SHELF_DISCREPANCY_FP_EPSILON = 1e-9; // PHẢI giống SHELF_THRESHOLD_FP_EPSILON — cùng lý do bù sai số JS tại biên %
function classifyShelfSystemStockDiscrepancy(systemStock, trackedTotal) {
  const s = Number(systemStock), t = Number(trackedTotal);
  if (!Number.isFinite(s) || !Number.isFinite(t) || t <= 0) return null; // không đủ dữ liệu để so sánh
  if (s < t * 0.9 - SHELF_DISCREPANCY_FP_EPSILON) return 'RED';
  if (s < t - SHELF_DISCREPANCY_FP_EPSILON) return 'YELLOW';
  return 'SAFE';
}
// Tra tồn kho hệ thống theo mã hàng/mã vạch (khớp 1 trong 2 — cùng dung nạp như mọi nơi khác). null nếu
// chưa tải được dữ liệu API đối tác (chưa cấu hình/chưa có Mã Điểm) — KHÔNG phải 0 (0 nghĩa là CÓ dữ
// liệu và tồn kho thật = 0, khác hẳn ý nghĩa "không biết").
//
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng kèm ảnh chụp — cùng 1 mã hàng hiện "0" ở tab Hạn Sử Dụng nhưng
// hiện "8" ở tab Đối Chiếu): dữ liệu thô từ API Tồn Kho BRGMART có thể trả NHIỀU dòng cho CÙNG 1 mã hàng
// (VD theo lô/kho con khác nhau, xem lib/shelfInventoryAggregate.js — đã vá cho tab Đối Chiếu) — hàm này
// trước đây dùng `.find()` chỉ lấy đúng DÒNG ĐẦU TIÊN khớp, bỏ qua các dòng còn lại, nên 2 tab hiện 2 số
// khác nhau cho cùng 1 mã hàng dù cùng 1 nguồn dữ liệu. Đổi sang CỘNG DỒN mọi dòng khớp — cùng bản chất
// "tồn kho hệ thống của mã hàng này = tổng mọi dòng con" đã áp dụng cho Đối Chiếu.
function findSystemInventoryQtyForProduct(maHang, maVach) {
  if (!shelfSystemInventoryCache || !shelfSystemInventoryCache.length) return null;
  // maVach đã ghi nhận có thể là mã vạch PHỤ (dsMaVach), không nhất thiết là mã mặc định — rowHasMaVach()
  // so khớp CẢ danh sách, xem chú thích đầy đủ ở hàm đó.
  const matches = shelfSystemInventoryCache.filter(r => (maHang && r.maHang === maHang) || (maVach && rowHasMaVach(r, maVach)));
  if (!matches.length) return null;
  return matches.reduce((sum, r) => sum + (Number(r.soLuongTon) || 0), 0);
}
// LỖI ĐÃ VÁ (11/2026, người dùng báo kèm 2 ảnh chụp cùng lúc: cột "Tồn Kho Hệ Thống" ở tab "⏰ Hạn Sử
// Dụng" hiện "3" trong khi tab "📊 Đối Chiếu" hiện "9" cho ĐÚNG 1 mã hàng, hỏi "cả hai đều realtime phải
// không?"): hàm này TRƯỚC ĐÂY chỉ tải "shelfSystemInventoryCache" ĐÚNG 1 LẦN DUY NHẤT mỗi phiên làm việc
// (bỏ qua hẳn việc tải lại nếu cache đã có dữ liệu, bất kể đã cũ bao lâu) — nếu tab "📷 Ghi Nhận"/"⏰ Hạn
// Sử Dụng"/"💲 Kiểm Tra Giá" được mở sớm (nạp cache từ lúc đó), rồi tồn kho hệ thống được đồng bộ lại ở
// server (job nền mỗi ~20 phút, xem jobs/inventorySync.js), mở lại "Hạn Sử Dụng" sau đó vẫn hiện số CŨ từ
// cache, không bao giờ tự làm mới cho tới khi tải lại cả trang — khác hẳn "📊 Đối Chiếu"
// (loadShelfReconciliation()) vốn LUÔN tự tải lại MỚI mỗi lần mở tab, nên 2 tab lệch nhau dù cùng 1
// nguồn dữ liệu. Bỏ hẳn điều kiện "đã có cache thì bỏ qua" — LUÔN tải lại mới mỗi lần tab "Hạn Sử Dụng"
// được mở, cùng khuôn loadShelfSystemInventoryForRecordPicker() (Ghi Nhận/Kiểm Tra Giá) đã làm từ trước.
// Chi phí thêm không đáng kể — route GET /system-inventory chỉ đọc lại snapshot đã đồng bộ sẵn, syncSystemInventory({force:false})
// bên trong CHỈ thực sự gọi API đối tác khi đã tới chu kỳ cấu hình, không tăng thêm tải lên đối tác.
async function ensureShelfSystemInventoryForExpiry() {
  // Cache-first (MỚI, 12/2026, theo yêu cầu người dùng — xem docs/kiem-ke-kiem-soat-offline.md): hiện NGAY
  // bản cache sẵn có (nếu có) rồi mới gọi mạng làm mới ngầm, CÙNG nguyên lý đã áp dụng cho Đối Chiếu/Kiểm
  // Tra Giá — vào tab nhanh hơn (không phải chờ roundtrip), và dùng được NGAY cả khi mất mạng ngay từ đầu
  // (trước đây phải đợi fetch() thật sự thất bại mới rơi về cache).
  const cachedFirst = getShelfSystemInventoryOfflineFallback();
  if (cachedFirst) {
    shelfSystemInventoryCache = cachedFirst.rows || [];
    if (typeof renderShelfExpiryGroups === 'function') renderShelfExpiryGroups();
  }
  try {
    const res = await shelfFetch('/api/shelf-stock/system-inventory');
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) return; // chưa cấu hình API đối tác/chưa có Mã Điểm (hoặc lỗi tạm thời) -> giữ nguyên cache đang có (rỗng nếu chưa từng tải được lần nào, cột hiện "—")
    const data = await res.json();
    shelfSystemInventoryCache = Array.isArray(data.rows) ? data.rows : [];
    cacheShelfSystemInventoryOffline(shelfSystemInventoryCache, data.capNhatLuc);
  } catch (err) {
    // cachedFirst (nếu có) đã hiện sẵn ở trên — mất mạng thật không cần làm gì thêm ở đây.
  }
}
// --- Bộ lọc "⏰ Hạn Sử Dụng": Quầy Kệ/Mã Vạch/Mã Hàng/Tên Sản Phẩm/Người Cập Nhật Gần Nhất (text) + Số
// Lượng (khoảng từ-đến) + Trạng Thái Hạn (danh sách — khớp đúng 3 mức badge đã có: EXPIRED/Đã hết hạn,
// SOON/Còn ≤7 ngày, OK/Còn hạn). Mã Vạch/Mã Hàng (11/2026, theo yêu cầu người dùng: "thêm cột mã vạch và
// mã hàng để có thể tham chiếu với ghi nhận" — tự đối chiếu 1 sản phẩm giữa 2 tab) nay CŨNG là cột hiện
// trên bảng này (renderShelfExpiryGroups()), nên thêm luôn vào bộ lọc cho nhất quán.
let shelfExpiryFilters = { shelfLocation: '', maVach: '', maHang: '', productName: '', editor: '', qtyMin: '', qtyMax: '', status: '', createdFrom: '', createdTo: '', expiryFrom: '', expiryTo: '' };
let _shelfExpiryFilterCollapsed = true;
function applyShelfExpiryFilterPanelState() {
  const panel = document.getElementById('shelfExpiryFilterPanel');
  const btn = document.getElementById('btnToggleShelfExpiryFilter');
  if (!panel) return;
  panel.classList.toggle('hidden', _shelfExpiryFilterCollapsed);
  if (btn) btn.textContent = _shelfExpiryFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleShelfExpiryFilterPanel() {
  _shelfExpiryFilterCollapsed = !_shelfExpiryFilterCollapsed;
  applyShelfExpiryFilterPanelState();
}
function onShelfExpiryFilterChanged() {
  shelfExpiryFilters = {
    shelfLocation: document.getElementById('sefShelfLocation')?.value.trim() || '',
    maVach: document.getElementById('sefMaVach')?.value.trim() || '',
    maHang: document.getElementById('sefMaHang')?.value.trim() || '',
    productName: document.getElementById('sefProductName')?.value.trim() || '',
    editor: document.getElementById('sefEditor')?.value.trim() || '',
    qtyMin: document.getElementById('sefQtyMin')?.value ?? '',
    qtyMax: document.getElementById('sefQtyMax')?.value ?? '',
    status: document.getElementById('sefStatus')?.value || '',
    createdFrom: document.getElementById('sefCreatedFrom')?.value || '',
    createdTo: document.getElementById('sefCreatedTo')?.value || '',
    expiryFrom: document.getElementById('sefExpiryFrom')?.value || '',
    expiryTo: document.getElementById('sefExpiryTo')?.value || ''
  };
  resetListPage('shelfExpiry');
  renderShelfExpiryGroups();
}
function clearShelfExpiryFilters() {
  ['sefShelfLocation', 'sefMaVach', 'sefMaHang', 'sefProductName', 'sefEditor', 'sefQtyMin', 'sefQtyMax', 'sefStatus', 'sefCreatedFrom', 'sefCreatedTo', 'sefExpiryFrom', 'sefExpiryTo'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  shelfExpiryFilters = { shelfLocation: '', maVach: '', maHang: '', productName: '', editor: '', qtyMin: '', qtyMax: '', status: '', createdFrom: '', createdTo: '', expiryFrom: '', expiryTo: '' };
  resetListPage('shelfExpiry');
  renderShelfExpiryGroups();
}
function shelfExpiryRecordMatchesFilters(r, now) {
  const f = shelfExpiryFilters;
  if (!shelfFilterTextMatch(`${r.shelfLocationCode || ''} ${r.shelfLocationName || ''}`, f.shelfLocation)) return false;
  if (!shelfFilterTextMatch(r.maVach, f.maVach)) return false;
  if (!shelfFilterTextMatch(r.maHang, f.maHang)) return false;
  if (!shelfFilterTextMatch(r.productName, f.productName)) return false;
  if (!shelfFilterTextMatch(r.lastEditedByName, f.editor)) return false;
  const qty = Number(r.quantity) || 0;
  if (f.qtyMin !== '' && qty < Number(f.qtyMin)) return false;
  if (f.qtyMax !== '' && qty > Number(f.qtyMax)) return false;
  if (f.status) {
    const exp = new Date(r.expiryDate); exp.setHours(0, 0, 0, 0);
    const diffDays = Math.round((exp - now) / 86400000);
    const st = diffDays < 0 ? 'EXPIRED' : (diffDays <= 7 ? 'SOON' : 'OK');
    if (st !== f.status) return false;
  }
  // Lọc theo khoảng ngày (11/2026, theo yêu cầu người dùng "lọc theo ngày tháng năm... thời gian ghi
  // nhận. Thời gian hết hạn") — dùng isInDateRange() dùng chung (core.js, đã tự parse đúng định dạng
  // "HH:MM:SS D/M/YYYY" của createdAt lẫn ISO của expiryDate).
  if (!isInDateRange(r.createdAt, f.createdFrom, f.createdTo)) return false;
  if (!isInDateRange(r.expiryDate, f.expiryFrom, f.expiryTo)) return false;
  return true;
}
// shelfExpiryComputedItems() (11/2026, tách ra từ renderShelfExpiryGroups() để dùng CHUNG cho cả render
// màn hình LẪN exportShelfExpiryExcel() — tránh viết lại 2 lần cùng 1 logic nhóm lô/union-find + tính
// Trạng Thái Hạn/so Tồn Kho Hệ Thống). Trả về TOÀN BỘ danh sách đã lọc + sắp xếp (CHƯA phân trang) kèm dữ
// liệu tính sẵn (diffDays/badge/soldOut/groupTotal/systemQty/status) cho mỗi dòng.
function shelfExpiryComputedItems() {
  const showSoldOut = !!document.getElementById('vhShelfExpiryShowSoldOut')?.checked;
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const allTracked = shelfItemsForOwnStore(DB.shelfRecords).filter(r => r.expiryDate && Number(r.quantity) > 0);
  // Tổng theo NHÓM mã hàng — dùng để so với tồn kho hệ thống Ở MỨC SẢN PHẨM, không phải từng dòng lô
  // riêng lẻ (xem chú thích đầu khối). "CÙNG sản phẩm" phải khớp ĐÚNG quy tắc "maHang HOẶC maVach" dùng
  // xuyên suốt tính năng này (lib/shelfRecordUpsert.js::findMatchingActiveShelfRecord(),
  // jobs/shelfStockThresholdAlert.js::sumTodaySkuQuantity()) — so khớp CHÍNH XÁC theo cặp (dept,maHang,
  // maVach) như trước đây là lỗi thật đã xảy ra: 1 lô quét bằng camera (có maVach, maHang tự khớp) và 1
  // lô gõ tay (chỉ có maHang, KHÔNG có maVach) của CÙNG 1 sản phẩm bị tách thành 2 nhóm riêng, mỗi nhóm so
  // riêng với tồn kho hệ thống nên hầu như luôn báo "an toàn" giả dù tổng thật đã lệch. Dùng Union-Find
  // đơn giản: 2 bản ghi coi là CÙNG sản phẩm nếu chia sẻ maHang HOẶC maVach (bắc cầu — nếu A~B qua maHang
  // và B~C qua maVach thì A,B,C cùng 1 nhóm).
  const dsuParent = new Map();
  const dsuFind = (x) => {
    while (dsuParent.get(x) !== x) { dsuParent.set(x, dsuParent.get(dsuParent.get(x))); x = dsuParent.get(x); }
    return x;
  };
  const dsuUnion = (a, b) => { const ra = dsuFind(a), rb = dsuFind(b); if (ra !== rb) dsuParent.set(ra, rb); };
  const dsuEnsure = (x) => { if (!dsuParent.has(x)) dsuParent.set(x, x); };
  const recordNodeKey = (r) => `R:${r.dept}:${r.id}`;
  allTracked.forEach(r => {
    const rk = recordNodeKey(r);
    dsuEnsure(rk);
    if (r.maHang) { const hk = `H:${r.dept}:${r.maHang}`; dsuEnsure(hk); dsuUnion(rk, hk); }
    if (r.maVach) { const vk = `V:${r.dept}:${r.maVach}`; dsuEnsure(vk); dsuUnion(rk, vk); }
  });
  const groupTotals = new Map(); // root -> tổng
  allTracked.forEach(r => {
    const root = dsuFind(recordNodeKey(r));
    groupTotals.set(root, (groupTotals.get(root) || 0) + (Number(r.quantity) || 0));
  });
  const groupTotalOf = (r) => groupTotals.get(dsuFind(recordNodeKey(r))) ?? (Number(r.quantity) || 0);
  const fefoAllocation = computeShelfSalesAllocationByRecordId(getEffectiveShelfDept(), shelfSalesQuantityCache && shelfSalesQuantityCache.byMaHang, undefined, shelfPriorSold(shelfOwnHistoryCache, getEffectiveShelfDept()));
  const activeExpiryRange = shelfTotalSalesRangeForCurrentDept(shelfExpiryTotalSalesRange, 'shelfExpiryTotalSalesColHeader');
  const fefoTotalAllocation = computeShelfSalesAllocationByRecordId(getEffectiveShelfDept(), activeExpiryRange ? activeExpiryRange.byMaHang : (shelfSalesQuantityCache && shelfSalesQuantityCache.byMaHang), activeExpiryRange && activeExpiryRange.dateFrom);
  const items = (showSoldOut ? shelfItemsForOwnStore(DB.shelfRecords).filter(r => r.expiryDate) : allTracked)
    .filter(r => shelfExpiryRecordMatchesFilters(r, now));
  return items.map(r => {
    const exp = new Date(r.expiryDate); exp.setHours(0, 0, 0, 0);
    const diffDays = Math.round((exp - now) / 86400000);
    let badge;
    if (diffDays < 0) badge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700">Đã hết hạn</span>`;
    else if (diffDays <= 7) badge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700">Còn ${diffDays} ngày</span>`;
    else badge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-600">Còn hạn</span>`;
    const soldOut = Number(r.quantity) <= 0;
    // Chỉ so Tồn Kho Hệ Thống cho dòng ĐÚNG siêu thị mình — shelfSystemInventoryCache tải từ
    // GET /system-inventory, server LUÔN tự tra theo req.freshUser.dept (xem routes/shelfStock.js), tức
    // CHỈ phản ánh đúng số liệu của siêu thị NGƯỜI ĐANG XEM. 1 Quản Lý Vùng xem được dòng của SIÊU THỊ
    // KHÁC qua shelfReportView (lib/recordViewScope.js) — nếu vẫn so dòng đó với cache này sẽ so nhầm
    // với tồn kho hệ thống của SIÊU THỊ MÌNH, không phải của siêu thị dòng đó — lỗi thật đã xảy ra. Để
    // trống (null) cho dòng khác siêu thị thay vì so sai.
    let groupTotal = null, systemQty = null, status = null;
    if (!soldOut && r.dept === getEffectiveShelfDept()) {
      groupTotal = groupTotalOf(r);
      systemQty = findSystemInventoryQtyForProduct(r.maHang, r.maVach);
      if (systemQty !== null) status = classifyShelfSystemStockDiscrepancy(systemQty, groupTotal);
    }
    // Số Lượng Bán Hôm Nay/Còn Lại (ước tính, phân bổ FEFO) — chỉ có khi đúng siêu thị mình (cùng điều
    // kiện với systemQty ở trên) VÀ nhóm mã hàng của dòng này có dữ liệu Số Lượng Bán hôm nay.
    let soldToday = null, remainingToday = null, totalSold = null;
    if (!soldOut && r.dept === getEffectiveShelfDept() && fefoAllocation.has(r.id)) {
      const alloc = fefoAllocation.get(r.id);
      soldToday = alloc.soldToday;
      remainingToday = alloc.remainingToday;
    }
    if (!soldOut && r.dept === getEffectiveShelfDept() && fefoTotalAllocation.has(r.id)) {
      totalSold = fefoTotalAllocation.get(r.id).soldToday;
    }
    return { r, diffDays, badge, soldOut, groupTotal, systemQty, status, soldToday, remainingToday, totalSold };
  }).sort((a, b) => a.diffDays - b.diffDays);
}
function renderShelfExpiryGroups() {
  const tbody = document.getElementById('vhShelfExpiryBody');
  if (!tbody) return;
  populateShelfFilterSuggestions('sef', shelfItemsForOwnStore(DB.shelfRecords).filter(r => r.expiryDate));
  const rows = shelfExpiryComputedItems();
  const paginationEl = document.getElementById('paginationContainer_shelfExpiry');
  if (paginationEl) paginationEl.innerHTML = buildPaginationBoxHTML('shelfExpiry', 'renderShelfExpiryGroups');
  const pageRows = paginateList('shelfExpiry', rows, 'renderShelfExpiryGroups', 'sản phẩm');
  tbody.innerHTML = pageRows.length ? pageRows.map(({ r, badge, soldOut, groupTotal, systemQty, status, soldToday, remainingToday, totalSold }) => {
    if (editingShelfRecordId === r.id) return renderShelfRecordEditRow(r, 4, 8, 'expiry');
    let rowClass = 'border-b';
    let stockCell = '<span class="text-gray-400 italic">—</span>';
    if (systemQty !== null) {
      const groupNote = groupTotal !== Number(r.quantity) ? ` <span class="text-[10px] text-gray-400">(tổng theo dõi mã này: ${groupTotal})</span>` : '';
      if (status === 'RED') { rowClass += ' bg-red-50'; stockCell = `<span class="font-bold text-red-700">${systemQty}</span>${groupNote}`; }
      else if (status === 'YELLOW') { rowClass += ' bg-amber-50'; stockCell = `<span class="font-bold text-amber-700">${systemQty}</span>${groupNote}`; }
      else { stockCell = `<span class="text-gray-700">${systemQty}</span>${groupNote}`; }
    }
    const soldTodayCell = soldToday === null ? '<span class="text-gray-400 italic">—</span>' : `<span class="text-gray-700">${escapeHtml(String(soldToday))}</span>`;
    const totalSoldCell = totalSold === null ? '<span class="text-gray-400 italic">—</span>' : `<span class="text-gray-700">${escapeHtml(String(totalSold))}</span>`;
    const remainingTodayCell = remainingToday === null ? '<span class="text-gray-400 italic">—</span>' : `<span class="font-semibold ${remainingToday <= 0 ? 'text-red-700' : 'text-gray-700'}">${escapeHtml(String(remainingToday))}</span>`;
    return `
    <tr class="${rowClass} ${soldOut ? 'opacity-60' : ''}">
      <td class="p-2">${escapeHtml(r.shelfLocationCode || '')} — ${escapeHtml(r.shelfLocationName || '')}</td>
      <td class="p-2">${escapeHtml(r.productName || '')}</td>
      <td class="p-2">${escapeHtml(r.maVach || '')}</td>
      <td class="p-2">${escapeHtml(r.maHang || '')}</td>
      <td class="p-2 text-right">${escapeHtml(String(r.quantity ?? ''))}</td>
      <td class="p-2 text-right">${soldTodayCell}</td>
      <td class="p-2 text-right">${totalSoldCell}</td>
      <td class="p-2 text-right">${remainingTodayCell}</td>
      <td class="p-2">${escapeHtml(new Date(r.expiryDate).toLocaleDateString('vi-VN'))}</td>
      <td class="p-2">${soldOut ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-200 text-gray-600">⚪ Đã bán hết — ngừng theo dõi</span>' : badge + renderShelfScanRecencyBadge(r)}</td>
      <td class="p-2">${stockCell}</td>
      <td class="p-2">${escapeHtml(r.creatorName || '')}</td>
      <td class="p-2">${renderShelfRecordLastEditedCell(r)}</td>
      <td class="p-2">${renderShelfRecordActionsCell(r, 'expiry')}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="14" class="p-3 text-center text-gray-400">Chưa có sản phẩm nào có hạn sử dụng</td></tr>`;
}
// exportShelfExpiryExcel() (11/2026, theo yêu cầu người dùng) — dùng CHUNG shelfExpiryComputedItems()
// (toàn bộ danh sách đã lọc, KHÔNG bị cắt theo trang) để Excel xuất đủ, không chỉ đúng trang đang xem.
function exportShelfExpiryExcel() {
  const rows = shelfExpiryComputedItems();
  if (!rows.length) return alert('Chưa có sản phẩm nào (khớp bộ lọc) để xuất.');
  const columns = [
    { header: 'Quầy Kệ', key: 'shelfLocation', width: 22 },
    { header: 'Sản Phẩm', key: 'productName', width: 28 },
    { header: 'Mã Vạch', key: 'maVach', width: 18 },
    { header: 'Mã Hàng', key: 'maHang', width: 14 },
    { header: 'Số Lượng', key: 'quantity', width: 10 },
    { header: 'Số Lượng Bán (hôm nay)', key: 'soldToday', width: 16 },
    { header: shelfTotalSalesRangeForCurrentDept(shelfExpiryTotalSalesRange) ? `Tổng Bán (${formatDateVN(shelfExpiryTotalSalesRange.dateFrom)} - ${formatDateVN(shelfExpiryTotalSalesRange.dateTo)})` : 'Tổng Bán (hôm nay)', key: 'totalSold', width: 20 },
    { header: 'Số Lượng Còn Lại (ước tính)', key: 'remainingToday', width: 18 },
    { header: 'Hạn Sử Dụng', key: 'expiryDate', width: 14 },
    { header: 'Trạng Thái Hạn', key: 'statusHan', width: 16 },
    { header: 'Tồn Kho Hệ Thống', key: 'sysStock', width: 16 },
    { header: 'Tổng Theo Dõi Mã Này', key: 'groupTotal', width: 20 },
    { header: 'Người Ghi Nhận', key: 'creatorName', width: 20 },
    { header: 'Thời Gian Ghi Nhận', key: 'createdAt', width: 18 },
    { header: 'Người Cập Nhật Gần Nhất', key: 'lastEditedByName', width: 20 },
    { header: 'Cập Nhật Gần Nhất Lúc', key: 'lastEditedAt', width: 18 }
  ];
  const dataRows = rows.map(({ r, diffDays, soldOut, groupTotal, systemQty, soldToday, remainingToday, totalSold }) => ({
    shelfLocation: `${r.shelfLocationCode || ''} — ${r.shelfLocationName || ''}`,
    productName: r.productName || '', maVach: r.maVach || '', maHang: r.maHang || '',
    quantity: Number(r.quantity) || 0,
    soldToday: soldToday === null ? '' : soldToday,
    totalSold: totalSold === null ? '' : totalSold,
    remainingToday: remainingToday === null ? '' : remainingToday,
    expiryDate: r.expiryDate ? new Date(r.expiryDate).toLocaleDateString('vi-VN') : '',
    statusHan: soldOut ? 'Đã bán hết' : (diffDays < 0 ? 'Đã hết hạn' : (diffDays <= 7 ? `Còn ${diffDays} ngày` : 'Còn hạn')),
    sysStock: systemQty === null ? '' : systemQty,
    groupTotal: groupTotal === null ? '' : groupTotal,
    creatorName: r.creatorName || '', createdAt: r.createdAt || '',
    lastEditedByName: r.lastEditedByName || '', lastEditedAt: r.lastEditedAt || ''
  }));
  downloadXlsxFromServer(`HanSuDung_${new Date().toISOString().slice(0, 10)}.xlsx`, 'HanSuDung', columns, dataRows);
}

// ===== Phần E — Offline-first cho "📷 Ghi Nhận" (11/2026) =====
// IndexedDB riêng cho module này (KHÔNG đụng gì tới dữ liệu khác) — 3 object store:
//  - meta            {key, value}        — chỉ 1 dòng {key:'dept', value:'<dept lúc cache>'} để tự phát
//                                           hiện đổi siêu thị (đổi tài khoản/chuyển ca) và XOÁ SẠCH cache
//                                           cũ trước khi dùng (không cho thấy nhầm dữ liệu siêu thị khác).
//  - cachedLocations {id, ...}            — bản sao DB.shelfLocations lúc gần nhất còn online, dùng làm
//                                           nguồn cho picker lúc offline (effectiveShelfLocations()).
//  - pendingRecords  {clientRecordId,...} — hàng đợi payload CHƯA gửi lên được (mất mạng lúc Lưu Ghi
//                                           Nhận) — mỗi dòng {clientRecordId, payload, shelfLocationLabel,
//                                           queuedAt}, gửi lại khi có mạng (trySyncPendingShelfRecords()).
// shelfOfflineLocationsCache/shelfOfflinePendingCache là BẢN SAO trong JS (đồng bộ lại sau mỗi lần đọc/
// ghi IndexedDB) — populateShelfLocationPicker()/renderShelfRecordRecentList() đọc trực tiếp 2 biến này
// (đồng bộ, không await) thay vì phải await IndexedDB mỗi lần vẽ lại danh sách.
const SHELF_OFFLINE_DB_NAME = 'hcrcShelfOfflineDb';
// Version 4 (12/2026) — thêm 5 store cho "Online/Offline Kiểm Kê" (xem đề xuất
// docs/kiem-ke-kiem-soat-offline.md): 'kkShelves' (cache danh sách quầy kệ ĐƯỢC PHÉP theo từng mode quét,
// đã CÓ SẴN field kiemKeLocked từ shelfLocations gốc nên dùng luôn làm cache trạng thái Khoá, không cần
// store riêng), 'kkSessionInfo' (cache kỳ đang hoạt động + các cờ Khoá/Xác Nhận của TỪNG quầy kệ, key
// `${mode}_${shelfLocationId}`), 'kkConfirmLists' (cache danh sách đã Xác Nhận của Tab 6, key
// `${kind}_${sessionId}`), 'kkPendingScans' (hàng đợi lượt quét CHƯA gửi lên được, key tự sinh
// clientScanId) và 'kkPendingConfirms' (hàng đợi Xác Nhận/Gỡ Xác Nhận CHƯA gửi lên được, key
// `${kind}_${shelfLocationId}` — ghi đè khi queue lại CÙNG quầy kệ, xem queueKkConfirmOffline()).
// Version 3 (12/2026) — thêm store 'priceCatalog' (cache "bảng giá" offline cho "💲 Kiểm Tra Giá", đồng
// bộ ngầm qua GET /api/shelf-stock/price-catalog — xem syncShelfPriceCatalogSilently()) — nâng version
// để onupgradeneeded chạy lại trên DB v1/v2 đã có từ trước, bổ sung thêm store mới mà KHÔNG mất dữ liệu
// các store cũ (mỗi dòng tạo store đều tự guard bằng objectStoreNames.contains()). Version 2 (11/2026) —
// thêm store 'systemInventory' (cache kết quả GET /system-inventory lúc còn online, dùng khi mất mạng
// cho cả picker "🔎 Chọn Từ Tồn Kho Hệ Thống" và màn "📊 Đối Chiếu").
const SHELF_OFFLINE_DB_VERSION = 4;
let shelfOfflineDbPromise = null;
let shelfOfflineLocationsCache = [];
let shelfOfflinePendingCache = [];
// ===== Cache JS (đồng bộ, không await) cho "Online/Offline Kiểm Kê" — nạp lại trong
// ensureShelfOfflineReady(), ghi qua các hàm cacheKk.../queueKk... ngay dưới. =====
let kkOfflineShelvesCache = {}; // { [mode]: { items, cachedAt } }
let kkOfflineSessionInfoCache = {}; // { [`${mode}_${shelfLocationId}`]: { session, shelfLocked, shelfConfirmed, shelfKiemSoatConfirmed, shelfGomMaConfirmed, loc, cachedAt } }
let kkOfflineConfirmListsCache = {}; // { [`${kind}_${sessionId}`]: { items, cachedAt } }
let kkOfflinePendingScans = []; // [{ clientScanId, mode, sessionId, shelfLocationId, maHang, maVach, tenHang, qty, shelfLocationLabel, queuedAt, lastError }]
let kkOfflinePendingConfirms = []; // [{ key, kind, action, sessionId, shelfLocationId, confirmationId, shelfLocationLabel, queuedAt, lastError }]
// kkManualOfflineMode (MỚI, 12/2026, theo yêu cầu người dùng — mạng chập chờn, xem renderKkOfflineModeBar()
// ở dưới) — CỐ Ý KHÔNG lưu vào localStorage/IndexedDB (chỉ sống trong phiên trình duyệt hiện tại, mất khi
// tải lại trang) — tránh quên tắt từ hôm trước rồi hôm sau vẫn âm thầm offline mà không biết.
let kkManualOfflineMode = false;
let shelfOfflineSystemInventoryCache = null; // {rows, capNhatLuc, cachedAt} hoặc null (chưa cache lần nào)
// Cache offline RIÊNG cho màn Đối Chiếu (key 'recon', KHÔNG dùng chung key 'cache' với picker/Hạn Sử
// Dụng) — từ 11/2026 Đối Chiếu chỉ nhận mảng ĐÃ LỌC (chỉ mã đã scan hôm nay, xem loadShelfReconciliation()),
// nếu lẫn chung 1 slot cache với 2 nơi còn lại thì lúc mất mạng picker/Hạn Sử Dụng sẽ vô tình đọc nhầm
// mảng đã bị lọc nhỏ của Đối Chiếu thay vì mảng đầy đủ mà chúng cần.
let shelfOfflineReconCache = null;
// Cache offline RIÊNG cho màn Báo Cáo (key 'report', MỚI 12/2026 — xem docs/kiem-ke-kiem-soat-offline.md
// "Báo Cáo — Thêm Cache Offline Mới") — CÙNG lý do tách riêng key 'recon' ở trên: Báo Cáo (nhánh 1 siêu
// thị) cũng chỉ nhận mảng ĐÃ LỌC theo scope=recon, lẫn chung slot với picker/Hạn Sử Dụng (shelfOfflineSystemInventoryCache,
// vốn cần mảng ĐẦY ĐỦ để khớp mã quét) sẽ làm hỏng khả năng khớp mã của Ghi Nhận/Hạn Sử Dụng/Kiểm Kê sau
// khi người dùng chỉ đơn giản xem qua tab Báo Cáo.
let shelfOfflineReportCache = null;
// Cache offline "bảng giá" (💲 Kiểm Tra Giá, 12/2026) — {rows, capNhatLuc, fetchedAt, maDiem, cachedAt}
// hoặc null (chưa đồng bộ lần nào). rows là mảng kết quả giá TỪNG mã (đúng hình dạng checkPrice() trả về
// — maHang/tenHang/maVach/giaThuong/giaKhuyenMai/coKhuyenMai/capNhatLuc), do server tự "dựng bulk giả"
// (jobs/priceSync.js) — KHÁC shelfOfflineSystemInventoryCache (không có field giá).
let shelfOfflinePriceCatalogCache = null;
// Cache offline cho tab "📦 Tồn Kho" (MỚI, 11/2026) — {byDept, cachedAt} hoặc null. byDept giữ ĐÚNG
// hình dạng server trả về (GET /api/stocktake/system-inventory) — {[dept]: {rows, fetchedAt, capNhatLuc}}
// — khác shelfOfflineSystemInventoryCache (chỉ scope 1 siêu thị hiện tại của người dùng).
let kkOfflineInventoryCache = null;
let kkInventoryByDept = {}; // dữ liệu đang hiển thị trên tab (từ server hoặc fallback offline)
// Cache offline cho Tab 7 "📊 Báo Cáo" CỦA KIỂM KÊ (MỚI, 12/2026, theo yêu cầu người dùng "tôi cần cái
// này để có báo cáo nhanh" — KHÁC HẲN shelfOfflineReportCache ở trên, đó là Báo Cáo của Kiểm Soát Hàng
// Hóa, 2 module độc lập) — {sessionId, compareKey, data, cachedAt} hoặc null. CHỈ 1 "ô nhớ" (y hệt
// kkOfflineInventoryCache) — cache-first chỉ áp dụng khi ĐANG xem ĐÚNG kỳ + đúng tổ hợp "So Sánh" đã cache
// lần gần nhất (so khớp sessionId + compareKey, xem getKkReportOfflineFallback()) — đổi sang kỳ khác thì
// coi như chưa có cache, không hiện nhầm số của kỳ trước.
let kkOfflineReportCache = null;
function openShelfOfflineDb() {
  if (!window.indexedDB) return Promise.reject(new Error('Trình duyệt không hỗ trợ IndexedDB'));
  if (shelfOfflineDbPromise) return shelfOfflineDbPromise;
  shelfOfflineDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(SHELF_OFFLINE_DB_NAME, SHELF_OFFLINE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('cachedLocations')) db.createObjectStore('cachedLocations', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('pendingRecords')) db.createObjectStore('pendingRecords', { keyPath: 'clientRecordId' });
      if (!db.objectStoreNames.contains('systemInventory')) db.createObjectStore('systemInventory', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('priceCatalog')) db.createObjectStore('priceCatalog', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('kkShelves')) db.createObjectStore('kkShelves', { keyPath: 'mode' });
      if (!db.objectStoreNames.contains('kkSessionInfo')) db.createObjectStore('kkSessionInfo', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('kkConfirmLists')) db.createObjectStore('kkConfirmLists', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('kkPendingScans')) db.createObjectStore('kkPendingScans', { keyPath: 'clientScanId' });
      if (!db.objectStoreNames.contains('kkPendingConfirms')) db.createObjectStore('kkPendingConfirms', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return shelfOfflineDbPromise;
}
// Promisify 1 thao tác IndexedDB đơn giản (get/getAll/put/delete/clear) trên 1 object store.
function shelfOfflineTx(db, storeName, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    // Ghi thì phải chờ giao dịch xong hẳn: tải lại trang hoặc hết dung lượng trước lúc đó là chưa lưu.
    if (mode === 'readwrite') { tx.oncomplete = () => resolve(req.result); tx.onabort = () => reject(tx.error || new Error('Không ghi được vào bộ nhớ máy')); }
    else req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
// Gọi 1 LẦN mỗi khi vào tab "📷 Ghi Nhận"/mở lại module — so `dept` hiện tại với dept đã gắn trên cache
// IndexedDB cũ, LỆCH (đổi tài khoản siêu thị khác trên cùng máy) thì xoá sạch 2 store dữ liệu trước khi
// nạp lại — rồi đồng bộ lại 2 biến cache JS từ IndexedDB.
// CỐ Ý dùng currentUser.dept THẬT ở đây (KHÔNG đổi sang getEffectiveShelfDept()) — offline-first chỉ
// phục vụ ĐÚNG siêu thị thật của thiết bị/tài khoản (quét hàng tại chỗ không có mạng), không liên quan
// tới quyền shelfAnyStoreAccess (tiện ích kiểm tra CHÉO siêu thị khác, giả định luôn có mạng). Đổi theo
// override sẽ khiến mỗi lần chọn siêu thị khác tự XOÁ SẠCH hàng đợi pendingRecords CHƯA đồng bộ của
// chính siêu thị mình — rủi ro mất dữ liệu thật không đáng có.
// Máy dùng chung: mỗi lượt chờ gửi mang tên người quét (username). Người khác đăng nhập thì KHÔNG gửi hộ (sai người
// quét) và KHÔNG xoá, chỉ báo số lượng; chính người đó đăng nhập lại mới gửi. Lượt cũ chưa ghi tên tính cho người
// đang đăng nhập nếu cùng siêu thị. Lượt của người khác để quá 30 ngày thì bỏ (kỳ kiểm kê đã đóng từ lâu).
const OFFLINE_QUEUES = { pendingRecords: 'clientRecordId', kkPendingScans: 'clientScanId', kkPendingConfirms: 'key' };
let offlineOthersPending = {}; // { username: số lượt }
function offlineQueueOwner() { return currentUser?.username || previousUsername || null; }
async function loadOwnOfflineQueue(db, store, deptChanged, others) {
  const own = [];
  for (const rec of await shelfOfflineTx(db, store, 'readonly', s => s.getAll()) || []) {
    if (rec.username ? rec.username === currentUser.username : !deptChanged) own.push(rec);
    else if (!rec.username || Date.now() - new Date(rec.queuedAt) > 30 * 86400000) await shelfOfflineTx(db, store, 'readwrite', s => s.delete(rec[OFFLINE_QUEUES[store]]));
    else others[rec.username] = (others[rec.username] || 0) + 1;
  }
  return own;
}
function offlineOthersNote() {
  const names = Object.keys(offlineOthersPending);
  return names.length ? `📌 Trên máy này còn lượt chưa gửi của: ${names.map(u => `${u} (${offlineOthersPending[u]})`).join(', ')}. Người đó đăng nhập lại trên máy này là tự gửi.` : '';
}
async function ensureShelfOfflineReady() {
  try {
    const db = await openShelfOfflineDb();
    const storedDept = await shelfOfflineTx(db, 'meta', 'readonly', s => s.get('dept'));
    const deptChanged = !!storedDept && storedDept.value !== currentUser.dept;
    if (deptChanged) {
      await shelfOfflineTx(db, 'cachedLocations', 'readwrite', s => s.clear());
      await shelfOfflineTx(db, 'systemInventory', 'readwrite', s => s.clear());
      await shelfOfflineTx(db, 'priceCatalog', 'readwrite', s => s.clear());
      await shelfOfflineTx(db, 'kkShelves', 'readwrite', s => s.clear());
      await shelfOfflineTx(db, 'kkSessionInfo', 'readwrite', s => s.clear());
      await shelfOfflineTx(db, 'kkConfirmLists', 'readwrite', s => s.clear());
    }
    shelfOfflineLocationsCache = await shelfOfflineTx(db, 'cachedLocations', 'readonly', s => s.getAll()) || [];
    const others = {}; // đếm riêng từng lượt chạy: hàm này có thể chạy chồng nhau
    shelfOfflinePendingCache = await loadOwnOfflineQueue(db, 'pendingRecords', deptChanged, others);
    shelfOfflineSystemInventoryCache = await shelfOfflineTx(db, 'systemInventory', 'readonly', s => s.get('cache')) || null;
    shelfOfflineReconCache = await shelfOfflineTx(db, 'systemInventory', 'readonly', s => s.get('recon')) || null;
    shelfOfflineReportCache = await shelfOfflineTx(db, 'systemInventory', 'readonly', s => s.get('report')) || null;
    shelfOfflinePriceCatalogCache = await shelfOfflineTx(db, 'priceCatalog', 'readonly', s => s.get('cache')) || null;
    kkOfflineInventoryCache = await shelfOfflineTx(db, 'systemInventory', 'readonly', s => s.get('kkInventory')) || null;
    kkOfflineReportCache = await shelfOfflineTx(db, 'systemInventory', 'readonly', s => s.get('kkReport')) || null;
    kkOfflineShelvesCache = {};
    (await shelfOfflineTx(db, 'kkShelves', 'readonly', s => s.getAll()) || []).forEach(r => { kkOfflineShelvesCache[r.mode] = r; });
    kkOfflineSessionInfoCache = {};
    (await shelfOfflineTx(db, 'kkSessionInfo', 'readonly', s => s.getAll()) || []).forEach(r => { kkOfflineSessionInfoCache[r.key] = r; });
    kkOfflineConfirmListsCache = {};
    (await shelfOfflineTx(db, 'kkConfirmLists', 'readonly', s => s.getAll()) || []).forEach(r => { kkOfflineConfirmListsCache[r.key] = r; });
    kkOfflinePendingScans = await loadOwnOfflineQueue(db, 'kkPendingScans', deptChanged, others);
    kkOfflinePendingConfirms = await loadOwnOfflineQueue(db, 'kkPendingConfirms', deptChanged, others);
    offlineOthersPending = others;
    // Ghi siêu thị mới SAU khi dọn xong, để bị ngắt giữa chừng thì lần sau dọn lại.
    await shelfOfflineTx(db, 'meta', 'readwrite', s => s.put({ key: 'dept', value: currentUser.dept }));
  } catch (err) {
    // IndexedDB không dùng được (trình duyệt cũ/chế độ ẩn danh chặn...) — bỏ qua, màn vẫn hoạt động
    // ONLINE bình thường, chỉ mất khả năng offline (không chặn luồng chính).
    console.warn('ensureShelfOfflineReady: IndexedDB không dùng được —', err.message);
  }
}
// Cache lại DB.shelfLocations mới nhất (gọi SAU MỖI LẦN tải/thêm/sửa quầy kệ lúc còn online) để dùng
// được lúc offline sau này.
async function cacheShelfLocationsOffline() {
  if (!DB.shelfLocations || !DB.shelfLocations.length) return;
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'cachedLocations', 'readwrite', s => s.clear());
    const tx = db.transaction('cachedLocations', 'readwrite');
    const store = tx.objectStore('cachedLocations');
    DB.shelfLocations.forEach(s => store.put(s));
    shelfOfflineLocationsCache = DB.shelfLocations.slice();
  } catch (err) { /* không chặn luồng chính nếu IndexedDB lỗi — xem ensureShelfOfflineReady() */ }
}
// Cache lại kết quả GET /system-inventory MỖI LẦN gọi thành công lúc còn online (gọi từ cả
// loadShelfSystemInventoryForRecordPicker()/loadShelfReconciliation()) — dùng khi mất mạng sau đó, xem
// getShelfSystemInventoryOfflineFallback(). Chỉ lưu đúng dept hiện tại (ensureShelfOfflineReady() tự xoá
// khi đổi dept THẬT của tài khoản/thiết bị), KHÔNG lẫn dữ liệu siêu thị khác.
//
// LỖI ĐÃ VÁ (12/2026, phát hiện khi thêm cache-first cho Đối Chiếu/Báo Cáo/Hạn Sử Dụng — xem
// test-shelf-recon-export-stale-dept-fix.js, CÙNG lớp lỗi đã vá cho _shelfReconLastArgsDept 11/2026):
// quyền "🔑 Được Chọn Siêu Thị Bất Kỳ" (shelfAnyStoreAccess) đổi `getEffectiveShelfDept()` MÀ KHÔNG đổi
// currentUser.dept thật — ensureShelfOfflineReady() chỉ xoá cache theo dept THẬT nên KHÔNG tự phát hiện
// được. Giờ MỌI entry cache đều ghi kèm `dept` = getEffectiveShelfDept() lúc lưu, và
// getShelfSystemInventoryOfflineFallback() TỪ CHỐI trả cache nếu dept đã lưu KHÁC dept đang xem hiện tại
// — tránh hiện NHẦM dữ liệu siêu thị A dưới tên đang xem siêu thị B (cache-first sẽ coi như "chưa có cache"
// và chờ load thật, đúng tinh thần vá gốc).
async function cacheShelfSystemInventoryOffline(rows, capNhatLuc, maDiem, cacheKey) {
  const key = cacheKey || 'cache';
  const entry = { key, rows, capNhatLuc, maDiem, dept: getEffectiveShelfDept(), cachedAt: new Date().toISOString() };
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'systemInventory', 'readwrite', s => s.put(entry));
  } catch (err) { /* không chặn luồng chính nếu IndexedDB lỗi — xem ensureShelfOfflineReady() */ }
  if (key === 'recon') shelfOfflineReconCache = entry;
  else if (key === 'report') shelfOfflineReportCache = entry;
  else shelfOfflineSystemInventoryCache = entry;
}
// Trả về bản cache gần nhất CHO ĐÚNG dept đang xem hiện tại (hoặc null nếu chưa cache lần nào/cache đang
// có thuộc dept KHÁC — xem chú thích "LỖI ĐÃ VÁ" ở cacheShelfSystemInventoryOffline() ngay trên). Dùng cho
// 2 trường hợp: (1) CHỈ gọi khi fetch thật sự lỗi MẠNG (navigator.onLine === false hoặc fetch() throw
// TypeError, cùng cách phân biệt đã dùng ở trySyncPendingShelfRecords()) — KHÔNG dùng để che lỗi nghiệp vụ
// thật (503 chưa cấu hình API/404 chưa có Mã Điểm); (2) cache-first — hiện NGAY trước khi gọi mạng (xem
// loadShelfReconciliation()/ensureShelfSystemInventoryForExpiry()/loadShelfReportTab()).
// cacheKey='recon'/'report' lấy đúng cache riêng của Đối Chiếu/Báo Cáo (mảng đã lọc, KHÁC mảng đầy đủ của
// picker/Hạn Sử Dụng) — xem shelfOfflineReconCache/shelfOfflineReportCache.
function getShelfSystemInventoryOfflineFallback(cacheKey) {
  const entry = cacheKey === 'recon' ? shelfOfflineReconCache : (cacheKey === 'report' ? shelfOfflineReportCache : shelfOfflineSystemInventoryCache);
  if (!entry) return null;
  // Cache cũ chưa từng có field `dept` (ghi trước đợt vá 12/2026 này) — coi là HỢP LỆ (không chặn oan) vì
  // tình huống rủi ro CHỈ phát sinh SAU khi field này tồn tại; entry nào có dept phải khớp đúng.
  if (entry.dept != null && entry.dept !== getEffectiveShelfDept()) return null;
  return entry;
}
// ===== "💲 Kiểm Tra Giá" — bảng giá offline (12/2026) =====
// Lưu lại bản bảng giá MỚI NHẤT nhận được từ GET /api/shelf-stock/price-catalog (cả lúc server trả bản
// CŨ đã có sẵn lẫn lúc đồng bộ ngầm xong có bản MỚI hơn — route đó luôn trả nguyên snapshot hiện có,
// không phân biệt "mới" hay "cũ" ở tầng HTTP) — CÙNG khuôn cacheShelfSystemInventoryOffline() ngay trên.
// dept: bảng giá là của siêu thị nào — đổi siêu thị thì không được dùng lẫn.
async function cacheShelfPriceCatalogOffline(rows, capNhatLuc, fetchedAt, maDiem, dept) {
  const entry = { key: 'cache', dept, rows: rows || [], capNhatLuc, fetchedAt, maDiem, cachedAt: new Date().toISOString() };
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'priceCatalog', 'readwrite', s => s.put(entry));
  } catch (err) { /* không chặn luồng chính nếu IndexedDB lỗi — xem ensureShelfOfflineReady() */ }
  shelfOfflinePriceCatalogCache = entry;
}
// Tra 1 mã hàng/mã vạch trong bảng giá offline hiện có — trả object CÙNG HÌNH DẠNG checkPrice() trả về
// (maHang/tenHang/maVach/giaThuong/giaKhuyenMai/coKhuyenMai/capNhatLuc) hoặc null nếu chưa có/chưa khớp.
function findShelfPriceCatalogOffline(maHang, maVach) {
  if (shelfOfflinePriceCatalogCache?.dept !== getEffectiveShelfDept()) return null;
  const rows = shelfOfflinePriceCatalogCache.rows;
  if (!rows || !rows.length) return null;
  // Siêu thị gộp nhiều Mã Điểm có thể có 2 dòng cho 1 mã: lấy dòng có khuyến mại trước, không có mới lấy giá thường.
  const pick = (test) => { const first = rows.find(test); return first && (rows.find(r => r.maHang === first.maHang && r.coKhuyenMai) || first); };
  if (maHang) {
    const hit = pick(r => r.maHang && String(r.maHang) === String(maHang));
    if (hit) return hit;
  }
  if (maVach) {
    // Mã vạch chính trước, mã phụ sau: phòng mã phụ của hàng này trùng mã chính của hàng khác.
    const hit = pick(r => r.maVach && String(r.maVach) === String(maVach)) || pick(r => rowHasMaVach(r, String(maVach)));
    if (hit) return hit;
  }
  return null;
}
// Gộp/ghi đè 1 kết quả giá VỪA TRA ONLINE (fallback do offline chưa có đủ — xem submitPriceCheckForLookup())
// vào bảng giá offline hiện có — để lần sau tra LẠI ĐÚNG mã này cũng có trong cache, dần dần "lấp đầy"
// những mã ngoài đợt đồng bộ ngầm theo lô (SKU mới thêm giữa 2 lần đồng bộ, hoặc Mã Điểm chưa từng đồng
// bộ xong). KHÔNG chờ đợt đồng bộ ngầm tiếp theo mới có — cập nhật NGAY sau mỗi lượt tra online thành công.
async function mergeShelfPriceCatalogOfflineOneResult(result, dept) {
  if (!result || !result.maHang || dept !== getEffectiveShelfDept()) return; // đã đổi siêu thị trong lúc chờ
  if (result.chuaHoiDu) return; // chưa hỏi được hết Mã Điểm: giữ dòng cũ, có thể đang có khuyến mại
  const current = shelfOfflinePriceCatalogCache?.dept === dept ? shelfOfflinePriceCatalogCache : null;
  // Bỏ mọi dòng cũ của mã này (siêu thị gộp có thể có 2 dòng) để khuyến mại đã hết không hiện lại lúc mất mạng.
  const rows = (current?.rows || []).filter(r => !r.maHang || String(r.maHang) !== String(result.maHang));
  rows.push(result);
  await cacheShelfPriceCatalogOffline(rows, current?.capNhatLuc || null, current?.fetchedAt || null, current?.maDiem || null, dept);
}
// Gọi NGAY khi vào tab "📋 Kiểm Soát Hàng Hóa"/"💲 Kiểm Tra Giá" (setVanHanhShelfSubTab(), KHÔNG chờ
// người dùng thao tác gì) — tự kéo bản bảng giá ĐANG CÓ trên server về máy (nhanh, server trả ngay dù
// cũ), ĐỒNG THỜI tự kích hoạt đồng bộ ngầm ở server nếu đã quá hạn (xem GET /price-catalog,
// jobs/priceSync.js) — HOÀN TOÀN ÂM THẦM theo đúng yêu cầu người dùng, KHÔNG hộp thoại hỏi xác nhận gì
// cả. Lỗi mạng (offline thật/chưa đăng nhập xong) chỉ bỏ qua — vẫn dùng được bản cache cũ đã có nếu có.
async function syncShelfPriceCatalogSilently() {
  const dept = getEffectiveShelfDept();
  try {
    const res = await shelfFetch('/api/shelf-stock/price-catalog');
    if (!res.ok) return; // lỗi nghiệp vụ (503 chưa cấu hình/403...) — im lặng, không chặn tra giá online bình thường
    const body = await res.json();
    if (dept === getEffectiveShelfDept()) await cacheShelfPriceCatalogOffline(body.rows, body.capNhatLuc, body.fetchedAt, body.maDiem, dept);
  } catch (err) {
    // Lỗi mạng thật (offline) — bỏ qua, màn Kiểm Tra Giá vẫn hoạt động bằng cache cũ (nếu có) + fallback
    // online khi có mạng lại, không cần báo lỗi gì cho người dùng ở bước "đồng bộ ngầm" này.
  }
}
// Lưu tạm 1 ghi nhận vào hàng đợi offline (mất mạng lúc bấm "Lưu Ghi Nhận") — shelfLocationLabel chỉ để
// HIỆN cho người dùng thấy ngay (tên quầy kệ), KHÔNG phải dữ liệu gửi lên server (server tự tra lại từ
// payload.shelfLocationId khi đồng bộ, xem extraValidate shelfRecords).
// storeOverrideDept (11/2026, theo yêu cầu người dùng — "nếu theo đúng logic offline thì tôi vẫn lưu
// được, sau đó tự đồng bộ ngược lên") — CHỤP LẠI đúng siêu thị đang chọn tạm (shelfStoreOverrideDept)
// NGAY LÚC LƯU, để trySyncPendingShelfRecords() gửi lại ĐÚNG siêu thị này khi đồng bộ sau, thay vì chặn
// hẳn việc lưu tạm như trước (xem chú thích CŨ đã gỡ tại submitShelfRecord()).
// Trả về true nếu đã nằm trong bộ nhớ máy (còn sau khi tải lại trang), false nếu chỉ giữ được trong trang.
async function queueShelfRecordOffline(payload, matchedLocation, storeOverrideDept) {
  let saved = false;
  // Số bán tại lúc ĐẾM, để gửi lên sau vẫn chỉ trừ phần bán sau lúc đếm. Không có số của đúng siêu thị, hoặc số lấy về đã quá
  // 45 phút (máy chủ lấy 30 phút một lần) thì để null.
  const cache = shelfSalesQuantityCache;
  const soldAtCount = payload.maHang && cache && cache.day === toShelfIsoDateOnly(new Date()) && Date.now() - new Date(cache.fetchedAt) < 45 * 60000 && cache.dept === (storeOverrideDept || currentUser?.dept) ? Number(cache.byMaHang?.[payload.maHang] ?? 0) : null;
  const rec = {
    soldAtCount,
    clientRecordId: payload.clientRecordId, payload, username: offlineQueueOwner(),
    shelfLocationLabel: matchedLocation ? `${matchedLocation.code} — ${matchedLocation.name}` : '',
    storeOverrideDept: storeOverrideDept || null,
    queuedAt: new Date().toISOString()
  };
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'pendingRecords', 'readwrite', s => s.put(rec));
    saved = true;
  } catch (err) { console.warn('queueShelfRecordOffline: không lưu được vào IndexedDB —', err.message); }
  shelfOfflinePendingCache.push(rec);
  return saved;
}
// Gửi lần lượt các bản ghi đang chờ trong hàng đợi lên server khi có mạng lại — qua ĐÚNG route
// POST /api/shelf-stock/records/upsert (KHÔNG còn callCreateAction('shelfRecords',...) nữa, vá lỗi thật:
// trước đây hàng đợi offline đi qua route generic LUÔN CHÈN bản ghi mới, bỏ qua hẳn logic "Ghi Nhận Theo
// Lô" — scan lại CÙNG lô 2 lần lúc mất mạng (VD kiểm buổi sáng rồi kiểm lại buổi chiều) sẽ tạo ra 2 dòng
// active riêng biệt thay vì ghi đè 1 dòng, làm sai lệch cả tổng "Tồn Hôm Nay" lẫn cảnh báo lệch Tồn Kho Hệ
// Thống). Đi qua CÙNG 1 route với lượt Ghi Nhận online bình thường còn tự giải quyết LUÔN bài toán "gửi
// trùng do mất response" (clientRecordId dedupe của route generic không áp dụng ở đây nữa) — vì khớp theo
// ĐÚNG Quầy Kệ+Mã Hàng/Mã Vạch+Hạn Sử Dụng, gửi lại nguyên payload cũ (do không chắc lần trước có tới nơi
// hay không) sẽ chỉ ghi đè lại ĐÚNG giá trị đó lên CÙNG 1 dòng — vô hại, không tạo dòng thứ 2.
// Gặp đúng 1 lỗi MẠNG (không phải lỗi server trả về) thì DỪNG NGAY cả lượt (vẫn đang offline, thử tiếp
// sau cũng vậy) — gặp lỗi SERVER (validate thật, VD quầy kệ đã bị ngừng dùng từ lúc queue tới giờ) thì bỏ
// qua đúng dòng đó, KHÔNG xoá khỏi hàng đợi (giữ lại để người dùng tự xử lý, tránh mất dữ liệu đã nhập),
// đi tiếp dòng khác.
let shelfOfflineSyncInFlight = false;
async function trySyncPendingShelfRecords() {
  if (shelfOfflineSyncInFlight || !navigator.onLine || !shelfOfflinePendingCache.length) return;
  shelfOfflineSyncInFlight = true;
  try {
    const db = await openShelfOfflineDb().catch(() => null); // máy không có bộ nhớ: lượt chỉ giữ trong trang vẫn phải gửi được
    const queue = shelfOfflinePendingCache.slice();
    for (const rec of queue) {
      if (!findQueuedRec(shelfOfflinePendingCache, rec)) continue; // vừa bị xoá khỏi hàng đợi
      try {
        // CỐ Ý dùng fetch() thường ở đây (KHÔNG phải shelfFetch()) — hàng đợi offline gửi lại đúng siêu
        // thị đã CHỤP LẠI ngay lúc lưu tạm (rec.storeOverrideDept, nếu lúc đó đang chọn siêu thị khác —
        // xem queueShelfRecordOffline()), KHÔNG dùng shelfStoreOverrideDept đang chọn ở phiên hiện tại
        // (có thể đã đổi/khác từ lúc đó tới giờ). Không override thì gửi trơn như cũ (siêu thị thật của
        // thiết bị). Server tự re-check quyền/tính hợp lệ MỖI LẦN (getShelfEffectiveUserFromReq()), không
        // tin suông giá trị đã lưu — mất quyền/siêu thị không còn hợp lệ giữa chừng sẽ bị 403/400 rõ ràng,
        // rơi đúng nhánh "lỗi server thật" bên dưới (giữ lại hàng đợi, không mất dữ liệu).
        const headers = { 'Content-Type': 'application/json' };
        if (rec.storeOverrideDept) headers['X-Shelf-Store-Override'] = encodeURIComponent(rec.storeOverrideDept);
        const res = await fetch('/api/shelf-stock/records/upsert', {
          method: 'POST', headers, body: JSON.stringify({ ...rec.payload, offline: { queuedAt: rec.queuedAt, soldAtCount: rec.soldAtCount } })
        });
        if (res.status === 401) return handleSessionExpired();
        const body = await res.json().catch(() => ({}));
        if (await kkSyncShouldWait(rec, res, 'pendingRecords')) break;
        if (!res.ok) throw new Error(body.error || 'Không thể đồng bộ ghi nhận');
        if (db) await shelfOfflineTx(db, 'pendingRecords', 'readwrite', s => s.delete(rec.clientRecordId));
        shelfOfflinePendingCache = shelfOfflinePendingCache.filter(p => p.clientRecordId !== rec.clientRecordId);
        if (body.wasUpdate) {
          const idx = DB.shelfRecords.findIndex(r => r.id === body.item.id);
          if (idx !== -1) DB.shelfRecords[idx] = body.item; else DB.shelfRecords.unshift(body.item);
        } else {
          DB.shelfRecords.unshift(body.item);
        }
      } catch (err) {
        if (err instanceof TypeError) break; // lỗi mạng thật — dừng cả lượt, thử lại lần sau.
        // Lỗi server thật (VD người ghi đã chuyển siêu thị) — giữ trong hàng đợi kèm lý do để hiện cho người dùng, thử dòng tiếp theo.
        rec.lastError = err.message;
      }
    }
  } finally {
    shelfOfflineSyncInFlight = false;
    renderShelfRecordRecentList();
  }
}
// ===== Online/Offline Kiểm Kê (12/2026, theo yêu cầu người dùng — xem docs/kiem-ke-kiem-soat-offline.md)
// — mở rộng ĐÚNG nguyên lý 3 giai đoạn đã dùng cho Ghi Nhận ở trên, áp dụng cho Gom Mã/Kiểm Đếm/Kiểm Soát
// (hàng đợi kkPendingScans) và Xác Nhận/Gỡ Xác Nhận (hàng đợi kkPendingConfirms), dùng CHUNG 1 DB
// hcrcShelfOfflineDb (không tạo DB riêng). =====

// Cache danh sách quầy kệ ĐƯỢC PHÉP (đã lọc allowlist + active ở server) cho 1 mode quét — gọi SAU MỖI
// LẦN GET /my-shelf-locations thành công lúc còn online (loadKkScanTab()). Mỗi item giữ NGUYÊN field
// `kiemKeLocked` từ shelfLocations gốc — dùng LUÔN làm cache trạng thái Khoá offline, không cần store
// riêng (xem effectiveKkShelves()/getKkShelfLockedOffline() ngay dưới).
async function cacheKkShelvesOffline(mode, items) {
  const entry = { mode, items: items || [], cachedAt: new Date().toISOString() };
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'kkShelves', 'readwrite', s => s.put(entry));
  } catch (err) { /* không chặn luồng chính nếu IndexedDB lỗi — xem ensureShelfOfflineReady() */ }
  kkOfflineShelvesCache[mode] = entry;
}
// Trả về danh sách quầy kệ dùng để vẽ picker: CÒN MẠNG dùng thẳng st.shelves (luôn mới nhất, hành vi CŨ
// không đổi) — chỉ fallback sang cache khi MẤT MẠNG THẬT (gọi /my-shelf-locations lỗi TypeError) hoặc khi
// đang hiển thị để biết "dữ liệu lúc hh:mm" lúc offline.
function getKkShelvesOffline(mode) { return kkOfflineShelvesCache[mode] || null; }

// Cache "trạng thái Kỳ/Khoá/Xác Nhận" của 1 quầy kệ cụ thể — gọi SAU MỖI LẦN GET /active-session-for-shelf
// thành công lúc còn online (onKkScanShelfChanged()) — key `${mode}_${shelfLocationId}` để tách riêng
// theo từng hành động (1 quầy kệ có thể Khoá/Xác Nhận khác nhau cho Gom Mã/Kiểm Đếm/Kiểm Soát).
function kkSessionInfoKey(mode, shelfLocationId) { return `${mode}_${shelfLocationId}`; }
async function cacheKkSessionInfoOffline(mode, shelfLocationId, info) {
  const key = kkSessionInfoKey(mode, shelfLocationId);
  const entry = { key, ...info, cachedAt: new Date().toISOString() };
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'kkSessionInfo', 'readwrite', s => s.put(entry));
  } catch (err) { /* không chặn luồng chính nếu IndexedDB lỗi — xem ensureShelfOfflineReady() */ }
  kkOfflineSessionInfoCache[key] = entry;
}
// CHỈ gọi khi fetch thật sự lỗi MẠNG (navigator.onLine === false hoặc fetch() throw TypeError) — cùng quy
// tắc getShelfSystemInventoryOfflineFallback() ở trên, KHÔNG dùng để che lỗi nghiệp vụ thật.
function getKkSessionInfoOffline(mode, shelfLocationId) { return kkOfflineSessionInfoCache[kkSessionInfoKey(mode, shelfLocationId)] || null; }

// Ngay sau khi tải xong danh sách quầy kệ ĐƯỢC PHÉP của 1 mode (loadKkScanTab(), lúc còn mạng) — chủ động
// tải TRƯỚC trạng thái Kỳ/Khoá/Xác Nhận của TỪNG quầy kệ trong danh sách đó (song song), để người dùng có
// đủ dữ liệu chọn quầy kệ NGAY cả khi mất mạng ngay sau đó — KHÔNG đợi người dùng tự bấm chọn từng quầy kệ
// 1 lần lúc còn mạng mới có cache. Âm thầm, không chặn vẽ giao diện ban đầu (fire-and-forget), không báo
// lỗi gì nếu 1 vài quầy kệ tải lỗi (vẫn còn quầy khác tải được).
async function prefetchKkSessionInfoForShelves(mode, shelves) {
  if (!navigator.onLine || !shelves || !shelves.length) return;
  await Promise.all(shelves.map(async (loc) => {
    try {
      const res = await fetch(`/api/stocktake/active-session-for-shelf?shelfLocationId=${loc.id}&mode=${mode}`);
      if (!res.ok) return;
      const body = await res.json().catch(() => null);
      if (body) await cacheKkSessionInfoOffline(mode, loc.id, body);
    } catch (err) { /* bỏ qua — còn cache cũ (nếu có) hoặc chưa cache được quầy này */ }
  }));
}

// Cache danh sách Xác Nhận hiện có của Tab 6 (1 trong 3 loại KIEMDEM/KIEMSOAT/GOMMA) — gọi SAU MỖI LẦN
// loadKkConfirmTab() thành công lúc còn online, dùng để vẽ lại đúng trạng thái ✅ lúc offline.
function kkConfirmListKey(kind, sessionId) { return `${kind}_${sessionId}`; }
async function cacheKkConfirmListOffline(kind, sessionId, items) {
  const key = kkConfirmListKey(kind, sessionId);
  const entry = { key, items: items || [], cachedAt: new Date().toISOString() };
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'kkConfirmLists', 'readwrite', s => s.put(entry));
  } catch (err) { /* không chặn luồng chính nếu IndexedDB lỗi */ }
  kkOfflineConfirmListsCache[key] = entry;
}
function getKkConfirmListOffline(kind, sessionId) { return kkOfflineConfirmListsCache[kkConfirmListKey(kind, sessionId)] || null; }

// ===== Hàng đợi quét offline (Gom Mã/Kiểm Đếm/Kiểm Soát) — xem submitKkScan() =====
// clientScanId LẤY NGUYÊN từ payload (sinh 1 LẦN DUY NHẤT ở submitKkScan(), KHÔNG tự sinh id mới ở đây) —
// id này vừa là KHOÁ CỦA DÒNG trong IndexedDB (xoá đúng dòng khi đồng bộ xong) vừa là idempotency key gửi
// lên server mỗi lần thử lại (xem trySyncPendingKkScans()/upsertScanCount()) — PHẢI là CÙNG MỘT giá trị
// xuyên suốt mọi lần gửi của đúng lượt quét này, nếu không cơ chế chống trùng sẽ mất tác dụng.
async function queueKkScanOffline(payload, shelfLocationLabel) { // trả về như queueShelfRecordOffline()
  let saved = false;
  const rec = {
    clientScanId: payload.clientScanId, username: offlineQueueOwner(),
    mode: payload.mode, sessionId: payload.sessionId, shelfLocationId: payload.shelfLocationId,
    maHang: payload.maHang, maVach: payload.maVach, tenHang: payload.tenHang, qty: payload.qty,
    shelfLocationLabel: shelfLocationLabel || '', queuedAt: new Date().toISOString(), lastError: null
  };
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'kkPendingScans', 'readwrite', s => s.put(rec));
    saved = true;
  } catch (err) { console.warn('queueKkScanOffline: không lưu được vào IndexedDB —', err.message); }
  kkOfflinePendingScans.push(rec);
  renderKkOfflineModeBar();
  return saved;
}
async function removeKkPendingScan(clientScanId) {
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'kkPendingScans', 'readwrite', s => s.delete(clientScanId));
  } catch (err) { /* bỏ qua */ }
  kkOfflinePendingScans = kkOfflinePendingScans.filter(p => p.clientScanId !== clientScanId);
  renderKkOfflineModeBar();
}
// Đồng bộ ngược từng lượt quét trong hàng đợi — ĐÚNG khuôn trySyncPendingShelfRecords(): gặp lỗi MẠNG thì
// dừng cả lượt ngay (thử lại lần sau); gặp lỗi SERVER thật (VD quầy kệ đã bị Khoá/Xác Nhận ngay trong lúc
// offline, kỳ đã đổi...) thì GIỮ NGUYÊN dòng đó trong hàng đợi kèm `lastError` RÕ RÀNG để người dùng/IT tự
// xem xét (xem renderKkScanList() hiện badge), KHÔNG âm thầm xoá hay âm thầm bỏ qua — rồi đi tiếp dòng
// khác (khác hàng đợi Ghi Nhận: lỗi dòng A không chặn dòng B vì mỗi dòng độc lập theo quầy kệ/mã riêng).
// Máy chủ đang khởi động lại/bận (5xx, 408, 429) không phải là từ chối: dừng, lượt sau gửi tiếp. Lỗi liền 15 lần (khoảng
// 5 phút) thì báo lỗi ở lượt đó và đi tiếp, không chặn các lượt sau.
// Số lần lỗi lưu cùng lượt chờ, để tải lại trang không đếm lại từ đầu.
async function kkSyncShouldWait(rec, res, store) {
  if (res.status < 500 && res.status !== 408 && res.status !== 429) { rec.serverErrors = 0; return false; }
  rec.serverErrors = (rec.serverErrors || 0) + 1;
  const wait = rec.serverErrors < 15;
  if (wait) rec.lastError = null;
  await saveOfflineQueueRec(store, rec);
  return wait;
}
// Lượt đó còn trong hàng đợi không. So theo mã + lúc xếp hàng + hành động, KHÔNG so đối tượng: đổi tab con là hàng đợi được
// nạp lại từ bộ nhớ máy thành đối tượng mới.
function findQueuedRec(list, rec) {
  const id = (p) => p.clientScanId || p.clientRecordId || p.key;
  return list.find(p => id(p) === id(rec) && p.queuedAt === rec.queuedAt && p.action === rec.action);
}
// Ghi lại trạng thái của 1 lượt chờ; bỏ qua nếu lượt đó vừa bị xoá/thay khỏi hàng đợi, kẻo nó sống lại.
async function saveOfflineQueueRec(store, rec) {
  const live = findQueuedRec([...shelfOfflinePendingCache, ...kkOfflinePendingScans, ...kkOfflinePendingConfirms], rec);
  if (!live) return;
  Object.assign(live, { serverErrors: rec.serverErrors, lastError: rec.lastError });
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, store, 'readwrite', s => s.put(rec));
  } catch (e) { /* máy không có bộ nhớ: chỉ giữ trong trang */ }
}
let kkScanSyncInFlight = false;
async function trySyncPendingKkScans() {
  if (kkScanSyncInFlight || !navigator.onLine || !kkOfflinePendingScans.length) return;
  kkScanSyncInFlight = true;
  let changed = false;
  try {
    const queue = kkOfflinePendingScans.slice();
    for (const rec of queue) {
      if (!findQueuedRec(kkOfflinePendingScans, rec)) continue; // vừa bị xoá khỏi hàng đợi
      try {
        const res = await fetch('/api/stocktake/counts/scan', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: rec.sessionId, shelfLocationId: rec.shelfLocationId, mode: rec.mode, maHang: rec.maHang, maVach: rec.maVach, tenHang: rec.tenHang, qty: rec.qty, clientScanId: rec.clientScanId })
        });
        if (res.status === 401) return handleSessionExpired();
        const body = await res.json().catch(() => ({}));
        if (await kkSyncShouldWait(rec, res, 'kkPendingScans')) break;
        if (!res.ok) throw new Error(body.error || 'Không thể đồng bộ lượt quét');
        await removeKkPendingScan(rec.clientScanId);
        changed = true;
      } catch (err) {
        if (err instanceof TypeError) break; // lỗi mạng thật — dừng cả lượt, thử lại lần sau.
        // Lỗi server thật — giữ trong hàng đợi kèm lý do, đi tiếp dòng khác.
        rec.lastError = err.message;
        await saveOfflineQueueRec('kkPendingScans', rec);
        changed = true;
      }
    }
  } finally {
    kkScanSyncInFlight = false;
    renderKkOfflineModeBar();
    // Tải lại THẬT từ server (không chỉ vẽ lại cache cũ) cho tab đang mở đúng quầy kệ/kỳ — thay hẳn các
    // dòng "offline_..." tạm (xem applyOptimisticKkScan()) bằng id thật + số lượng đã được server cộng
    // dồn chính xác, tránh lệch nếu 2 thiết bị cùng offline-quét 1 quầy kệ rồi lần lượt đồng bộ.
    if (changed) {
      Object.keys(kkScanState).forEach(tabKey => {
        const st = kkScanState[tabKey];
        if (st.selectedShelfId && st.session) loadKkScanCounts(tabKey);
      });
      renderKkConfirmShelfList(); renderKkConfirmSoatShelfList(); renderKkConfirmGomMaShelfList(); // dòng ⏳ nói đúng số lượt còn chờ/bị từ chối
    }
    if (currentUser) await trySyncPendingKkConfirms(); // Xác Nhận đang đợi các lượt quét vừa gửi xong
  }
}

// ===== Hàng đợi Xác Nhận/Gỡ Xác Nhận offline (Tab 6) — khác hàng đợi quét ở chỗ queue theo KEY ghi đè
// (1 hành động đang chờ MỚI NHẤT mỗi quầy kệ, không cộng dồn) vì Xác Nhận là trạng thái bật/tắt chứ không
// phải chuỗi sự kiện cộng dồn như quét — xem queueKkConfirmOffline(). =====
const KK_CONFIRM_ROUTE = Object.freeze({
  KIEMDEM: 'shelf-confirmations', KIEMSOAT: 'shelf-kiem-soat-confirmations', GOMMA: 'shelf-gom-ma-confirmations'
});
// Khoá có tên người thao tác để người sau xác nhận cùng quầy không ghi đè lượt chờ của người trước.
function kkPendingConfirmKey(kind, shelfLocationId) { return getKkPendingConfirm(kind, shelfLocationId)?.key || `${kind}_${shelfLocationId}_${offlineQueueOwner()}`; }
// action: 'confirm' | 'unconfirm'. confirmationId CHỈ cần cho 'unconfirm' (id THẬT đã có từ lần đồng bộ
// trước — KHÔNG thể Gỡ Xác Nhận offline 1 dòng CHƯA từng xác nhận thành công lúc còn mạng, xem
// renderKkConfirm...ShelfList() chỉ hiện nút Gỡ cho dòng đã có id thật).
// Nếu hành động MỚI đưa quầy kệ về ĐÚNG trạng thái đã đồng bộ gần nhất (VD offline bấm Xác Nhận rồi bấm
// Gỡ lại trước khi có mạng) thì XOÁ hẳn khỏi hàng đợi thay vì giữ 1 hành động vô nghĩa — so với
// `alreadyConfirmedOnServer` (true nếu dòng đang có id thật từ lần đồng bộ trước, tức ĐANG xác nhận trên
// server) truyền vào từ nơi gọi.
async function queueKkConfirmOffline(kind, shelfLocationId, sessionId, action, confirmationId, shelfLocationLabel, alreadyConfirmedOnServer) {
  const key = kkPendingConfirmKey(kind, shelfLocationId);
  if ((action === 'confirm' && alreadyConfirmedOnServer) || (action === 'unconfirm' && !alreadyConfirmedOnServer)) {
    // Quay lại ĐÚNG trạng thái đã đồng bộ — không cần gửi gì cả, xoá pending cũ (nếu có) là đủ.
    await removeKkPendingConfirm(key);
    return null;
  }
  const rec = { key, username: offlineQueueOwner(), kind, action, sessionId, shelfLocationId, confirmationId: confirmationId || null, shelfLocationLabel: shelfLocationLabel || '', queuedAt: new Date().toISOString(), lastError: null };
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'kkPendingConfirms', 'readwrite', s => s.put(rec));
  } catch (err) { console.warn('queueKkConfirmOffline: không lưu được vào IndexedDB —', err.message); }
  kkOfflinePendingConfirms = kkOfflinePendingConfirms.filter(p => p.key !== key);
  kkOfflinePendingConfirms.push(rec);
  renderKkOfflineModeBar();
  return rec;
}
async function removeKkPendingConfirm(key) {
  try {
    const db = await openShelfOfflineDb();
    await shelfOfflineTx(db, 'kkPendingConfirms', 'readwrite', s => s.delete(key));
  } catch (err) { /* bỏ qua */ }
  kkOfflinePendingConfirms = kkOfflinePendingConfirms.filter(p => p.key !== key);
  renderKkOfflineModeBar();
}
function getKkPendingConfirm(kind, shelfLocationId) { return kkOfflinePendingConfirms.find(p => p.kind === kind && Number(p.shelfLocationId) === Number(shelfLocationId)) || null; }
let kkConfirmSyncInFlight = false;
async function trySyncPendingKkConfirms() {
  if (kkConfirmSyncInFlight || !navigator.onLine || !kkOfflinePendingConfirms.length) return;
  kkConfirmSyncInFlight = true;
  let changed = false;
  try {
    const queue = kkOfflinePendingConfirms.slice();
    for (const rec of queue) {
      if (!findQueuedRec(kkOfflinePendingConfirms, rec)) continue; // vừa bị huỷ hoặc đổi hành động
      if (rec.action === 'confirm' && kkUnsentScansOf(rec.kind, rec.shelfLocationId, rec.sessionId).length) continue; // lượt quét phải tới trước
      const route = KK_CONFIRM_ROUTE[rec.kind];
      try {
        let res;
        if (rec.action === 'confirm') {
          res = await fetch(`/api/stocktake/${route}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: rec.sessionId, shelfLocationId: rec.shelfLocationId })
          });
        } else {
          res = await fetch(`/api/stocktake/${route}/${rec.confirmationId}`, { method: 'DELETE' });
        }
        if (res.status === 401) return handleSessionExpired();
        const body = await res.json().catch(() => ({}));
        // 404 ở ĐÚNG lượt Gỡ Xác Nhận (MỚI, 12/2026 — chống báo sai "bị từ chối" khi mạng chập chờn): lần
        // gửi TRƯỚC đã xoá thành công nhưng phản hồi bị rớt, client tưởng lỗi nên giữ lại thử tiếp — lần
        // sau gọi lại DELETE cùng id sẽ nhận 404 "không tìm thấy", vì dòng đó ĐÃ bị xoá rồi — đây là THÀNH
        // CÔNG (đạt đúng trạng thái mong muốn: không còn xác nhận), không phải lỗi, nên coi như xong, xoá
        // khỏi hàng đợi, KHÔNG hiện cảnh báo "bị từ chối" (đúng tinh thần idempotent — khác Xác Nhận POST
        // vốn đã tự idempotent sẵn phía server, không cần vá riêng).
        if (await kkSyncShouldWait(rec, res, 'kkPendingConfirms')) break;
        if (!res.ok && !(rec.action === 'unconfirm' && res.status === 404)) {
          throw new Error(body.error || 'Không thể đồng bộ Xác Nhận');
        }
        if (findQueuedRec(kkOfflinePendingConfirms, rec)) await removeKkPendingConfirm(rec.key); // đổi hành động trong lúc gửi thì giữ hành động mới
        changed = true;
      } catch (err) {
        if (err instanceof TypeError) break; // lỗi mạng thật — dừng cả lượt, thử lại lần sau.
        rec.lastError = err.message;
        await saveOfflineQueueRec('kkPendingConfirms', rec);
        changed = true;
      }
    }
  } finally {
    kkConfirmSyncInFlight = false;
    if (changed && kkConfirmSessionId) loadKkConfirmTab();
    if (changed && kkConfirmGomMaSessionId) loadKkConfirmGomMaTab();
  }
}

// Đăng ký 1 LẦN DUY NHẤT lúc module này được nạp lần đầu (lazy-load theo cụm Vận Hành) — tự gọi lại khi
// trình duyệt báo "có mạng trở lại", không cần người dùng tự bấm nút nào để đồng bộ.
if (!window.__shelfOfflineOnlineListenerAdded) {
  window.__shelfOfflineOnlineListenerAdded = true;
  window.addEventListener('online', () => { trySyncPendingShelfRecords(); trySyncPendingKkScans(); trySyncPendingKkConfirms(); });
}
// Nhịp tự thử đồng bộ ĐỊNH KỲ mỗi 20 giây (MỚI, 12/2026, theo yêu cầu người dùng — mạng CHẬP CHỜN: đứng ở
// vị trí sóng yếu, quét xong, đi ra chỗ có sóng nhưng KHÔNG chuyển tab nào/không có gì để trình duyệt tự
// bắn sự kiện "online" — trước đây hàng đợi có thể bị "treo" khá lâu vì không có gì chủ động thử lại).
// Hoàn toàn rẻ khi KHÔNG có gì để đồng bộ (2 hàm tự return ngay dòng đầu nếu hàng đợi rỗng) và khi thật sự
// mất mạng (navigator.onLine false -> return ngay, KHÔNG gọi fetch() nào cả) — chỉ thực sự tốn 1 lượt gọi
// mạng khi vừa có pending VỪA có vẻ đang có sóng, đúng lúc cần thử.
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng thật — IT test offline "Ghi Nhận" ở chỗ sóng yếu/chập chờn: có
// mạng lại nhưng KHÔNG tự đồng bộ, kiểm tra không thấy dữ liệu): nhịp tự thử đồng bộ 20 giây này tạo ra
// SAU tính năng offline "Ghi Nhận" (trySyncPendingShelfRecords(), thuộc Kiểm Soát Hàng Hoá) nhưng chỉ
// được thêm 2 hàm của Kiểm Kê (KkScans/KkConfirms) — bỏ sót đúng hàm Ghi Nhận, nên hàng đợi Ghi Nhận CHỈ
// còn trông chờ đúng sự kiện "online" của trình duyệt (không phải lúc nào cũng bắn ra ở mạng chập chờn,
// y hệt tình huống nhịp 20 giây này sinh ra để xử lý) — thêm vào đây cho ĐỦ cả 3 hàng đợi offline.
if (!window.__kkOfflineHeartbeatAdded) {
  window.__kkOfflineHeartbeatAdded = true;
  setInterval(() => { trySyncPendingShelfRecords(); trySyncPendingKkScans(); trySyncPendingKkConfirms(); }, 20000);
}

// ===== "✈️ Offline Thủ Công" (MỚI, 12/2026) — xem chú thích đầy đủ tại #kkOfflineModeBar/kiemKeSection.html
// + submitKkScan(). Bật/tắt dùng CHUNG cho mọi hành động (Gom Mã/Kiểm Đếm/Kiểm Soát/Xác Nhận) — không
// tách riêng từng tab vì thực tế là "đang đứng ở vị trí sóng yếu", không phải riêng từng thao tác. =====
function toggleKkManualOfflineMode() {
  kkManualOfflineMode = !kkManualOfflineMode;
  if (!kkManualOfflineMode) { trySyncPendingKkScans(); trySyncPendingKkConfirms(); }
  renderKkOfflineModeBar();
}
// Gọi lại MỖI LẦN hàng đợi (kkOfflinePendingScans/kkOfflinePendingConfirms) có thể đã đổi — xem các điểm
// gọi ở queueKkScanOffline()/trySyncPendingKkScans()/queueKkConfirmOffline()/trySyncPendingKkConfirms()/
// cancelKkPendingConfirm() — để số lượt đang chờ LUÔN đúng, hiện NGAY CẢ KHI đang ở sub-tab khác (không
// phải đúng tab/đúng quầy kệ mới thấy, khác hẳn banner ⏳ riêng từng quầy kệ ở renderKkScanList()).
function renderKkOfflineModeBar() {
  const btn = document.getElementById('btnKkManualOfflineToggle');
  const note = document.getElementById('kkOfflineModeNote');
  const countEl = document.getElementById('kkPendingSyncCount');
  if (!btn) return;
  if (kkManualOfflineMode) {
    btn.textContent = '🌐 Tắt Offline Thủ Công (quay lại trực tuyến)';
    btn.className = 'px-2 py-1 rounded font-bold bg-amber-500 text-white';
  } else {
    btn.textContent = '✈️ Bật Offline Thủ Công';
    btn.className = 'px-2 py-1 rounded font-bold bg-gray-200 text-gray-700';
  }
  if (note) {
    note.classList.toggle('hidden', !kkManualOfflineMode);
    note.textContent = kkManualOfflineMode ? '✈️ ĐANG Ở CHẾ ĐỘ OFFLINE THỦ CÔNG — mọi lượt quét/xác nhận CHƯA gửi lên server, nhớ tắt khi có sóng tốt trở lại.' : '';
  }
  const pendingTotal = kkOfflinePendingScans.length + kkOfflinePendingConfirms.length;
  if (countEl) {
    countEl.textContent = [pendingTotal ? `⏳ ${pendingTotal} lượt đang chờ đồng bộ` : '', offlineOthersNote()].filter(Boolean).join(' · ');
    countEl.classList.toggle('hidden', !countEl.textContent);
  }
}
// renderKkCurrentDeptBadge() (12/2026, theo yêu cầu TRỰC TIẾP người dùng: "khi vào màn hình kiểm kê ấy,
// người dùng được phân quyền vào siêu thị nào ấy, thì nó phải có một cái nút là bạn đang ở siêu thị nào,
// để sau này tôi sẽ xác nhận mọi người vào đúng siêu thị của mọi người chưa") — ban đầu hiện LUÔN cho MỌI
// người, kể cả admin/người được chọn nhiều siêu thị.
//
// LỖI THẬT ĐÃ VÁ (12/2026, phản hồi TRỰC TIẾP người dùng kèm ảnh chụp: "tôi là admin và tôi đang chưa
// chọn siêu thị nào mà lại ghi ở siêu thị IT?"): với người CHỌN ĐƯỢC NHIỀU siêu thị (admin/được gán quyền
// theo siêu thị), kkEffectiveDept() rơi về `currentUser.dept` hồ sơ cá nhân (VD tài khoản admin/IT có
// dept="IT Siêu thị" — vốn chỉ là 1 giá trị placeholder cho tài khoản không gắn hẳn 1 siêu thị bán lẻ nào,
// KHÔNG phải "siêu thị đang thao tác" thật) — badge tuyên bố chắc nịch "Bạn đang ở Siêu Thị: IT Siêu thị"
// dù người dùng CHƯA hề bấm chọn gì, gây hiểu nhầm nghiêm trọng (tưởng nhầm hệ thống tự gán sai). Mục
// đích gốc của badge ("xác nhận mọi người vào ĐÚNG siêu thị của mọi người") chỉ có ý nghĩa với NHÂN VIÊN
// cố định 1 siêu thị — với người chọn được nhiều siêu thị, ô "📍 Siêu thị:" (kkPeriodDeptRow) NGAY DƯỚI đã
// là nguồn-sự-thật duy nhất cho lựa chọn hiện tại, không cần thêm 1 badge tuyên bố riêng dễ gây hiểu nhầm
// — ẩn hẳn badge cho nhóm này, CÙNG cách renderVanHanhShelfStoreHeader() (Kiểm Soát Hàng Hóa) đã ẩn khối
// "📍 Siêu Thị: ..." tĩnh cho admin/shelfAnyStoreAccess, chỉ còn lại đúng 1 ô chọn, không có tuyên bố nào
// cạnh tranh — tham khảo/đồng bộ đúng theo khuôn đó (người dùng chỉ ra trực tiếp "cần giống như Kiểm Soát
// Hàng Hóa"). Hiện LUÔN, bất kể đang ở sub-tab nào của Kiểm Kê (CÙNG khuôn kkOfflineModeBar) — gọi ở đầu
// setKiemKeSubTab() (mỗi lần chuyển tab) + ngay sau khi kkPeriodDeptSelected đổi
// (onKkPeriodDeptInputChanged()/onKkShelfConfigDeptInputChanged()) để LUÔN khớp đúng thực tế, không bị
// trễ 1 nhịp.
function renderKkCurrentDeptBadge() {
  const el = document.getElementById('kkCurrentDeptBadge');
  if (!el) return;
  const multiStore = kkSelectableDepts(currentUser).length > 1;
  el.classList.toggle('hidden', multiStore);
  if (multiStore) return;
  el.textContent = `📍 Bạn đang ở Siêu Thị: ${kkEffectiveDept() || '(chưa rõ)'}`;
}

// ===== Phần D — Quét mã vạch bằng camera ở "📷 Ghi Nhận" (11/2026) =====
// Ưu tiên BarcodeDetector native (Android/Chrome) — không cần tải gì thêm. Trình duyệt KHÔNG hỗ trợ
// (Safari iOS...) thì tải LƯỜI thư viện ZXing từ /vendor/zxing/zxing.min.js (CHỈ lúc mở modal quét, xem
// scripts/copy-vendor-assets.js — tuân CSP script-src 'self', không gọi CDN ngoài).
let shelfBarcodeStream = null;
let shelfBarcodeRafId = null;
let shelfBarcodeZxingReader = null;
let shelfBarcodeZxingLoopTimer = null; // id setTimeout() đang chờ của vòng lặp vẽ-canvas-rồi-giải-mã (xem runShelfBarcodeZxingLoop())
let shelfBarcodeTorchOn = false; // trạng thái đèn flash hiện tại (chỉ có ý nghĩa khi nút #shelfBarcodeTorchBtn đang hiện)
let shelfBarcodeVisibilityHandler = null; // listener document.visibilitychange đang đăng ký (xem openShelfBarcodeModalCore()/closeShelfBarcodeModal())
// shelfBarcodeModalMode (MỚI, 11/2026, phục vụ "💲 Kiểm Tra Giá") — modal quét camera dùng CHUNG cho cả
// "📷 Ghi Nhận" (mặc định, điền #srSku + applyShelfBarcodeMatch()) lẫn Kiểm Tra Giá (điền #pcMaHang +
// submitPriceCheck() luôn) — CHỈ đổi NHÁNH xử lý ở onShelfBarcodeDecoded() theo biến này, giữ NGUYÊN
// 100% luồng/thứ tự xử lý cũ của 'RECORD' (không đụng tới hành vi Ghi Nhận đang hoạt động ổn định).
let shelfBarcodeModalMode = 'RECORD';
// kkBarcodeScanTabKey (12/2026, phục vụ Tab 2/3/4 Kiểm Kê — 'KK_SCAN') — NHỚ đúng tab (GOMMA/KIEMDEM/
// KIEMSOAT) đang mở modal quét, vì cả 3 tab dùng CHUNG 1 modal camera này (chỉ 1 modal trong DOM).
let kkBarcodeScanTabKey = null;
async function openShelfBarcodeModal() {
  shelfBarcodeModalMode = 'RECORD';
  return openShelfBarcodeModalCore();
}
function openShelfBarcodeModalForPriceCheck() {
  shelfBarcodeModalMode = 'PRICECHECK';
  return openShelfBarcodeModalCore();
}
function openShelfBarcodeModalForKkScan(tabKey) {
  shelfBarcodeModalMode = 'KK_SCAN';
  kkBarcodeScanTabKey = tabKey;
  return openShelfBarcodeModalCore();
}
async function openShelfBarcodeModalCore() {
  document.getElementById('shelfBarcodeModal').classList.remove('hidden');
  const statusEl = document.getElementById('shelfBarcodeStatus');
  statusEl.textContent = 'Đang mở camera...';
  // Kiểm tra HTTPS tường minh TRƯỚC khi thử mở camera (11/2026, theo tài liệu người dùng gửi) — báo rõ
  // ngay "trang không an toàn" thay vì để getUserMedia() ném lỗi mơ hồ (1 số trình duyệt báo
  // "NotAllowedError" y hệt lỗi từ chối quyền, dễ hiểu nhầm nguyên nhân là do người dùng bấm "Từ chối"
  // chứ không phải do thiếu HTTPS). window.isSecureContext đã TÍNH SẴN "http://localhost"/"https://..."
  // là an toàn, chỉ "http://" ra ngoài mới false.
  if (!window.isSecureContext) {
    statusEl.textContent = '⛔ Trang đang tải KHÔNG qua HTTPS — Safari/Chrome trên điện thoại sẽ không cấp quyền camera. Vui lòng truy cập qua địa chỉ https:// (hoặc nhập tay Mã SKU).';
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    statusEl.textContent = '⛔ Thiết bị/trình duyệt không hỗ trợ camera — vui lòng nhập tay Mã SKU.';
    return;
  }
  try {
    // width/height dùng "ideal" (không "exact") — trình duyệt/thiết bị tự hạ xuống mức hỗ trợ thật nếu
    // camera yếu, không báo lỗi/treo như "exact". facingMode dùng { ideal: 'environment' } (object, KHÔNG
    // phải chuỗi thường) — ĐỔI (11/2026, theo tài liệu người dùng gửi, rút từ chính ứng dụng "BRG Scan &
    // Checkout" của người dùng ĐÃ xác nhận quét được thật trên iPhone): khớp đúng khuôn constraint BRG
    // dùng, tránh khả năng 1 số bản Safari iOS diễn giải chuỗi trần khác với dạng { ideal }.
    shelfBarcodeStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    });
  } catch (err) {
    // Phân loại lỗi theo err.name (11/2026, theo tài liệu người dùng gửi) — LỖI THẬT đã sửa: trước đây
    // chỉ hiện nguyên err.message chung chung, không chỉ ra được nguyên nhân CỤ THỂ (từ chối quyền/không
    // có camera/lỗi khác) — nếu nguyên nhân thật là "từ chối quyền" (hay gặp nhất trên iPhone: lỡ bấm
    // "Không cho phép" ở hộp thoại xin quyền lần đầu, hoặc đã từng từ chối trước đó nên Safari không hỏi
    // lại) thì người dùng không biết phải vào Cài Đặt > Safari (hoặc Cài Đặt > [Tên app] nếu cài qua
    // "Thêm vào MH chính") bật lại quyền Camera — cứ tưởng là lỗi phần mềm.
    const n = err && err.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') {
      statusEl.textContent = '⛔ Trình duyệt/thiết bị đang CHẶN quyền camera cho trang này. Vào Cài Đặt > Safari (hoặc Cài Đặt > tên ứng dụng nếu đã cài lên màn hình chính) > Camera, bật lại quyền rồi thử lại — hoặc nhập tay Mã SKU.';
    } else if (n === 'NotFoundError' || n === 'OverconstrainedError') {
      statusEl.textContent = '⛔ Không tìm thấy camera phù hợp trên thiết bị này — vui lòng nhập tay Mã SKU.';
    } else {
      statusEl.textContent = `⛔ Không mở được camera (${err.message}) — vui lòng nhập tay Mã SKU.`;
    }
    return;
  }
  const video = document.getElementById('shelfBarcodeVideo');
  video.srcObject = shelfBarcodeStream;
  // playsinline/muted đã có sẵn tĩnh trên thẻ <video> (vanHanhSection.html) — gán lại CHỦ ĐỘNG qua JS ở
  // đây (kèm "webkit-playsinline", thuộc tính CŨ hơn cho vài bản Safari iOS rất cũ) theo đúng khuôn tài
  // liệu người dùng gửi — phòng vệ bổ sung, không thay cho thuộc tính tĩnh.
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.muted = true;
  try { await video.play(); } catch (err) { /* vài trình duyệt tự play khi có srcObject, bỏ qua lỗi autoplay */ }
  setupShelfBarcodeTorchButton();
  // Tự đóng modal (tắt camera) khi người dùng chuyển sang app/tab khác hoặc khoá màn hình (11/2026, theo
  // tài liệu người dùng gửi) — tránh camera chạy ngầm vô ích tốn pin nếu quên đóng tay. Gỡ listener này ở
  // closeShelfBarcodeModal() (gọi lại từ đây), không để tích luỹ nhiều listener qua nhiều lượt mở modal.
  if (shelfBarcodeVisibilityHandler) document.removeEventListener('visibilitychange', shelfBarcodeVisibilityHandler);
  shelfBarcodeVisibilityHandler = () => { if (document.hidden) closeShelfBarcodeModal(); };
  document.addEventListener('visibilitychange', shelfBarcodeVisibilityHandler);
  if (window.BarcodeDetector) {
    statusEl.textContent = 'Đưa mã vạch vào khung hình...';
    runShelfBarcodeDetectorLoop(video);
  } else {
    statusEl.textContent = 'Đang tải thư viện quét (trình duyệt không hỗ trợ quét sẵn)...';
    try {
      await loadZxingScript();
    } catch (err) {
      statusEl.textContent = `⛔ ${err.message} — vui lòng nhập tay Mã SKU.`;
      return;
    }
    statusEl.textContent = 'Đưa mã vạch vào khung hình...';
    runShelfBarcodeZxingLoop(video, statusEl);
  }
}
function closeShelfBarcodeModal() {
  document.getElementById('shelfBarcodeModal').classList.add('hidden');
  if (shelfBarcodeRafId) { cancelAnimationFrame(shelfBarcodeRafId); shelfBarcodeRafId = null; }
  if (shelfBarcodeZxingLoopTimer) { clearTimeout(shelfBarcodeZxingLoopTimer); shelfBarcodeZxingLoopTimer = null; }
  shelfBarcodeZxingReader = null; // MultiFormatReader cấp thấp không có .reset() — tạo mới mỗi lần mở modal (runShelfBarcodeZxingLoop()) nên không cần dọn trạng thái
  // LUÔN tắt track camera khi đóng modal (CHỦ ĐỘNG, không chờ GC) — tránh giữ camera/đèn báo quyền
  // truy cập camera mở vô thời hạn sau khi người dùng đã xong, tốn pin + gây khó chịu trên di động.
  if (shelfBarcodeStream) { shelfBarcodeStream.getTracks().forEach(t => t.stop()); shelfBarcodeStream = null; }
  // Dọn sạch srcObject (11/2026, theo tài liệu người dùng gửi) — tránh thẻ <video> còn giữ tham chiếu
  // tới 1 MediaStream đã dừng hẳn track, dù không có ảnh hưởng chức năng rõ ràng vẫn nên khớp đúng code
  // mẫu đã xác nhận hoạt động tốt.
  const videoEl = document.getElementById('shelfBarcodeVideo');
  if (videoEl) videoEl.srcObject = null;
  if (shelfBarcodeVisibilityHandler) { document.removeEventListener('visibilitychange', shelfBarcodeVisibilityHandler); shelfBarcodeVisibilityHandler = null; }
  shelfBarcodeTorchOn = false;
  const torchBtn = document.getElementById('shelfBarcodeTorchBtn');
  torchBtn.classList.add('hidden');
  torchBtn.classList.remove('bg-amber-500', 'text-gray-900');
  torchBtn.classList.add('bg-black/55', 'text-white');
}
// Đèn flash (11/2026, theo yêu cầu người dùng "xử lý giống scan & checkout" — đối chiếu BRG Scan &
// Checkout: "Nút đèn flash chỉ hiện khi camera hỗ trợ. Safari iPhone thường không hỗ trợ đèn flash qua
// trình duyệt, nên nút này có thể không có."). getCapabilities().torch chỉ có ý nghĩa SAU khi track đã
// active — gọi ngay sau getUserMedia() thành công, KHÔNG gọi được trước đó.
function setupShelfBarcodeTorchButton() {
  const torchBtn = document.getElementById('shelfBarcodeTorchBtn');
  const track = shelfBarcodeStream?.getVideoTracks?.()[0];
  const caps = track?.getCapabilities?.() || {};
  if (caps.torch) torchBtn.classList.remove('hidden');
  else torchBtn.classList.add('hidden');
}
async function toggleShelfBarcodeTorch() {
  const track = shelfBarcodeStream?.getVideoTracks?.()[0];
  if (!track) return;
  const next = !shelfBarcodeTorchOn;
  try {
    await track.applyConstraints({ advanced: [{ torch: next }] });
    shelfBarcodeTorchOn = next;
    const torchBtn = document.getElementById('shelfBarcodeTorchBtn');
    torchBtn.classList.toggle('bg-amber-500', next);
    torchBtn.classList.toggle('text-gray-900', next);
    torchBtn.classList.toggle('bg-black/55', !next);
    torchBtn.classList.toggle('text-white', !next);
  } catch (err) { /* thiết bị báo hỗ trợ (getCapabilities) nhưng applyConstraints vẫn có thể lỗi — bỏ qua, không chặn việc quét */ }
}
// Rung nhẹ xác nhận đã bắt được mã (11/2026, theo yêu cầu người dùng "xử lý giống scan & checkout") —
// navigator.vibrate không tồn tại trên nhiều trình duyệt/thiết bị (đặc biệt Safari iOS KHÔNG hỗ trợ API
// này) nên PHẢI kiểm tra tồn tại trước khi gọi, không có thì bỏ qua êm, không ảnh hưởng luồng quét.
function vibrateShelfBarcodeSuccess() {
  try { if (navigator.vibrate) navigator.vibrate(100); } catch (err) { /* 1 số trình duyệt ném lỗi nếu gọi ngoài ngữ cảnh tương tác người dùng — bỏ qua */ }
}
function onShelfBarcodeDecoded(text) {
  vibrateShelfBarcodeSuccess();
  if (shelfBarcodeModalMode === 'PRICECHECK') {
    closeShelfBarcodeModal();
    document.getElementById('pcMaHang').value = text;
    submitPriceCheck();
    return;
  }
  if (shelfBarcodeModalMode === 'KK_SCAN') {
    closeShelfBarcodeModal();
    // Tự quét-là-ghi-nhận-luôn (giống Kiểm Tra Giá, khác Ghi Nhận) — đúng nhịp "quét nhanh" của A5, số
    // lượng lấy đúng giá trị đang có ở ô SL (mặc định 1, người dùng có thể chỉnh trước khi quét liên tiếp
    // mã trùng số lượng > 1 lần 1).
    const cfg = KK_SCAN_TAB_CONFIG[kkBarcodeScanTabKey];
    if (cfg) {
      const input = document.getElementById(`${cfg.prefix}BarcodeInput`);
      if (input) input.value = text;
      submitKkScan(kkBarcodeScanTabKey);
    }
    return;
  }
  document.getElementById('srScanInput').value = text;
  applyUnifiedScanMatch(text);
  closeShelfBarcodeModal();
}
// Danh sách định dạng mã vạch cần đọc cho Ghi Nhận/Kiểm Tra Giá — ĐỔI (11/2026, theo yêu cầu người dùng
// "xử lý giống scan & checkout", xác nhận theo đúng danh sách BRG Scan & Checkout dùng cho mã vạch HÀNG
// HOÁ): bỏ 'qr_code' (QR bên BRG chỉ dành riêng cho quét mã giỏ hàng — 1 tính năng khác hẳn, không áp
// dụng cho Mã Vạch/Mã Hàng ở đây — bỏ bớt định dạng phải thử mỗi khung hình giúp giải mã nhanh hơn), thêm
// 'code_39'/'itf' (CODE_39 ở ZXing) — 1 số mã vạch thùng/sỉ của NCC dùng 2 định dạng này, trước đây hoàn
// toàn không đọc được. Dùng CHUNG 1 hằng số cho cả 2 nhánh BarcodeDetector (Android) lẫn ZXing (iPhone) —
// tránh lệch danh sách giữa 2 nhánh như trước đây.
const SHELF_BARCODE_DETECTOR_FORMATS = ['ean_13', 'ean_8', 'code_128', 'upc_a', 'upc_e', 'code_39', 'itf'];
function runShelfBarcodeDetectorLoop(video) {
  const detector = new window.BarcodeDetector({ formats: SHELF_BARCODE_DETECTOR_FORMATS });
  const tick = async () => {
    if (!shelfBarcodeStream) return; // modal đã đóng — dừng loop.
    try {
      const codes = await detector.detect(video);
      if (codes && codes.length) { onShelfBarcodeDecoded(codes[0].rawValue); return; }
    } catch (err) { /* lỗi decode 1 frame (video chưa kịp sẵn sàng...) — bỏ qua, thử frame tiếp theo */ }
    shelfBarcodeRafId = requestAnimationFrame(tick);
  };
  shelfBarcodeRafId = requestAnimationFrame(tick);
}
function loadZxingScript() {
  if (window.ZXing) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/zxing/zxing.min.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Không tải được thư viện quét mã vạch'));
    document.head.appendChild(s);
  });
}
// Rộng tối đa (px) của khung hình đưa vào giải mã ZXing, và khoảng cách giữa 2 lượt giải mã — khớp đúng
// thông số BRG Scan & Checkout (11/2026, theo yêu cầu người dùng "xử lý giống scan & checkout").
const SHELF_BARCODE_ZXING_MAX_WIDTH = 960;
const SHELF_BARCODE_ZXING_INTERVAL_MS = 120;
function runShelfBarcodeZxingLoop(video, statusEl) {
  try {
    // LỖI THẬT đã vá LẦN 1 (v30.4, 11/2026, người dùng báo "Kiểm Tra Giá/Ghi Nhận Quầy Kệ không hoạt
    // động trên iPhone"): khởi tạo reader KHÔNG truyền hints — mặc định ZXing cố decode MỌI định dạng nó
    // hỗ trợ (~15 định dạng) trên MỖI khung hình, quá chậm trên CPU thuần (không có BarcodeDetector tăng
    // tốc phần cứng như Android). Giới hạn ĐÚNG các định dạng cần dùng qua DecodeHintType.POSSIBLE_FORMATS
    // + bật TRY_HARDER.
    //
    // LỖI THẬT đã vá LẦN 2 (v30.6, vẫn theo yêu cầu người dùng "xử lý giống scan & checkout" — đối chiếu
    // cơ chế BRG Scan & Checkout): thêm co nhỏ khung hình (canvas ≤960px) trước khi giải mã thay vì giải
    // mã nguyên độ phân giải camera — NHƯNG người dùng xác nhận thử lại trên iPhone thật VẪN không quét
    // được, dù camera mở được/mã rõ trong khung hình.
    //
    // LỖI THẬT đã vá LẦN 3 (11/2026, người dùng gửi kèm tài liệu + code mẫu rút trực tiếp từ ứng dụng nội
    // bộ KHÁC của chính người dùng — "BRG Scan & Checkout" — ĐÃ xác nhận quét được thật trên iPhone): v30.6
    // vẫn gọi qua lớp `BrowserMultiFormatReader.decode(canvas)` (lớp bọc cấp cao của ZXing, tự quản lý 1
    // canvas nội bộ + đường quyết định video-hay-ảnh riêng) — nghi vấn lớp này xử lý khác đi trên 1 số bản
    // Safari iOS so với gọi THẲNG lớp giải mã cấp thấp. Đổi sang ĐÚNG pipeline BRG dùng, không qua lớp bọc
    // đó nữa: tự dựng `MultiFormatReader` (cấp thấp nhất, KHÔNG phải BrowserMultiFormatReader) +
    // `HTMLCanvasElementLuminanceSource` (ảnh xám từ canvas) + `BinaryBitmap`+`HybridBinarizer` (nhị phân
    // hoá thích nghi) hoàn toàn thủ công, đúng từng bước 1 như code mẫu BRG.
    const hints = new Map();
    hints.set(window.ZXing.DecodeHintType.POSSIBLE_FORMATS, [
      window.ZXing.BarcodeFormat.EAN_13, window.ZXing.BarcodeFormat.EAN_8,
      window.ZXing.BarcodeFormat.CODE_128, window.ZXing.BarcodeFormat.UPC_A,
      window.ZXing.BarcodeFormat.UPC_E, window.ZXing.BarcodeFormat.CODE_39,
      window.ZXing.BarcodeFormat.ITF
    ]);
    hints.set(window.ZXing.DecodeHintType.TRY_HARDER, true);
    shelfBarcodeZxingReader = new window.ZXing.MultiFormatReader();
    shelfBarcodeZxingReader.setHints(hints);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    // Vòng lặp setTimeout(...) RỒI MỚI requestAnimationFrame(...) (không phải setInterval thuần) — khớp
    // đúng mẫu BRG dùng: setTimeout giãn cách đúng SHELF_BARCODE_ZXING_INTERVAL_MS, requestAnimationFrame
    // đợi tới đúng nhịp vẽ kế tiếp của trình duyệt mới thực sự chụp khung hình — tránh chụp đúng lúc
    // trình duyệt đang bận vẽ dở, từng được cho là 1 trong các nguyên nhân khiến ảnh chụp từ canvas bị
    // rỗng/lỗi thời trên Safari iOS dù video vẫn đang phát bình thường.
    const loop = () => {
      if (!shelfBarcodeStream) return; // modal đã đóng (đã tắt track) — dừng hẳn, không hẹn tick tiếp theo nữa
      // readyState >= 2 (HAVE_CURRENT_DATA — đã có ít nhất 1 khung hình thật để vẽ) — chặt hơn hẳn chỉ
      // kiểm videoWidth (video có thể đã biết kích thước qua metadata nhưng CHƯA có khung hình thật nào).
      if (video.readyState >= 2 && video.videoWidth) {
        const w = Math.min(video.videoWidth, SHELF_BARCODE_ZXING_MAX_WIDTH);
        const h = Math.round(w * video.videoHeight / video.videoWidth);
        canvas.width = w; canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        try {
          const source = new window.ZXing.HTMLCanvasElementLuminanceSource(canvas);
          const bitmap = new window.ZXing.BinaryBitmap(new window.ZXing.HybridBinarizer(source));
          const result = shelfBarcodeZxingReader.decode(bitmap);
          if (result) onShelfBarcodeDecoded(result.getText());
        } catch (err) { /* NotFoundException (khung hình này chưa thấy mã) hoặc lỗi decode 1 frame — bỏ qua, thử khung tiếp theo */ }
      }
      shelfBarcodeZxingLoopTimer = setTimeout(() => { shelfBarcodeRafId = requestAnimationFrame(loop); }, SHELF_BARCODE_ZXING_INTERVAL_MS);
    };
    loop();
  } catch (err) {
    statusEl.textContent = `⛔ Không khởi tạo được bộ quét (${err.message}) — vui lòng nhập tay Mã SKU.`;
  }
}

// ===== "💲 Kiểm Tra Giá" (MỚI, 11/2026, theo yêu cầu người dùng: "siêu thị có thể kt nhanh giá của mặt
// hàng... đối tác gửi api check giá... chỉ hiện giá và ấn quét lại hoặc hủy nhé ko có lưu bất kỳ giá
// nào") — tra giá TRỰC TIẾP qua API đối tác (routes/shelfStock.js POST /price-check) mỗi lần quét/gõ.
// TUYỆT ĐỐI KHÔNG LƯU kết quả vào bất kỳ đâu (không AppData/DB/localStorage/biến toàn cục giữ lại qua
// lượt sau) — biến duy nhất giữ kết quả là #pcResult* trên DOM, bị XOÁ NGAY khi resetPriceCheck()/
// cancelPriceCheck() (reset form → gọi lại cả 2 cũng xoá luôn nội dung các p#pcResult*).
// 3 trạng thái loại trừ nhau: FORM (mặc định) → LOADING (đang gọi API) → ERROR hoặc RESULT (đều có nút
// quay lại FORM) — xem renderPriceCheckState().
function renderPriceCheckState(state) {
  const wrapByState = {
    FORM: 'priceCheckForm',
    LOADING: 'priceCheckLoadingWrap',
    ERROR: 'priceCheckErrorWrap',
    RESULT: 'priceCheckResultWrap',
    // SUFFIX_PICKER (11/2026, gõ tay 6 số cuối khớp NHIỀU mặt hàng — xem submitPriceCheck()): bắt buộc
    // người dùng tự chọn đúng 1 mặt hàng trước khi tra giá, không tự ý đoán.
    SUFFIX_PICKER: 'priceCheckSuffixPickerWrap'
  };
  Object.entries(wrapByState).forEach(([key, id]) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', key !== state);
  });
}
// resetPriceCheck() — "🔄 Quét Lại": xoá sạch kết quả cũ (reset form xoá luôn #pcMaHang, quay về trạng
// thái FORM xoá luôn nội dung #pcResult* khỏi tầm nhìn) rồi focus lại ô nhập để quét/gõ tiếp ngay mã
// khác — đúng nhịp "quét tới đâu, hỏi giá tới đó" của tài liệu đối tác.
function resetPriceCheck() {
  const form = document.getElementById('priceCheckForm');
  if (form) form.reset();
  renderPriceCheckState('FORM');
  const input = document.getElementById('pcMaHang');
  if (input) input.focus();
}
// cancelPriceCheck() — "✖️ Hủy": xoá sạch kết quả, quay về màn hình mặc định ban đầu (form nhập trống) —
// KHÁC "🔄 Quét Lại" (rescanPriceCheck() ngay dưới, mở thẳng camera) theo đúng yêu cầu người dùng.
function cancelPriceCheck() {
  resetPriceCheck();
}
// rescanPriceCheck() — "🔄 Quét Lại" (11/2026, theo yêu cầu người dùng: "ấn quét lại nó hiện ra camera
// quét tiếp"): xoá sạch kết quả cũ NHƯ resetPriceCheck() rồi mở LUÔN camera quét tiếp mặt hàng kế tiếp,
// không bắt người dùng quay về form nhập tay rồi phải bấm thêm "📷 Quét Mã" lần nữa.
function rescanPriceCheck() {
  resetPriceCheck();
  openShelfBarcodeModalForPriceCheck();
}
// resolveShelfPriceCheckLookupCode(rawInput) — API Giá Bán bản 1.1 (11/2026, đối tác gửi lại) nhận ĐÚNG
// 1 TRONG 2: maHang (mã nội bộ, 10 chữ số) HOẶC maVach (mã vạch EAN-13 thật in trên sản phẩm) — khác bản
// 1.0 CHỈ nhận maHang. Thứ tự ưu tiên xác định mã vừa gõ/quét là loại nào:
//   1. Thử khớp với Tồn Kho Hệ Thống (CÙNG cache dùng ở Ghi Nhận, matchShelfSystemInventoryByMaVach()/
//      shelfSystemInventoryCache) — khớp được maVach thì CHẮC CHẮN có maHang nội bộ tương ứng, trả
//      {maHang} (ưu tiên maHang hơn maVach đúng quy tắc đối tác công bố "gửi cả 2 thì ưu tiên maHang").
//   2. Không khớp (cache rỗng vì chưa từng mở Ghi Nhận, hoặc mặt hàng chưa khai mã vạch trong hệ thống
//      nguồn) — tự nhận diện qua ĐỊNH DẠNG: đúng 10 CHỮ SỐ (mã nội bộ BRGMART, xem tài liệu) -> gửi làm
//      maHang; còn lại (mã vạch EAN-13/EAN-8, hoặc bất kỳ chuỗi nào khác) -> gửi làm maVach, để server tự
//      tra theo mã vạch thật thay vì đoán sai thành mã nội bộ rồi luôn ra lỗi 404.
function resolveShelfPriceCheckLookupCode(rawInput) {
  const matched = matchShelfSystemInventoryByMaVach(rawInput);
  if (matched && matched.maHang) return { maHang: matched.maHang };
  if (/^\d{10}$/.test(rawInput)) return { maHang: rawInput };
  return { maVach: rawInput };
}
async function submitPriceCheck(e) {
  if (e && e.preventDefault) e.preventDefault();
  const rawInput = document.getElementById('pcMaHang').value.trim();
  if (!rawInput) return;
  // Gõ tay ĐÚNG 6 chữ số (11/2026, yêu cầu người dùng "gõ tay cho kiểm tra 6 số cuối theo mã ncc hoặc
  // nội bộ") — thử khớp theo ĐUÔI (6 số cuối) của Mã Hàng/Mã Vạch trong Tồn Kho Hệ Thống đã tải (xem
  // loadShelfSystemInventoryForRecordPicker() gọi khi vào tab, matchShelfSystemInventoryBySuffix() ở
  // trên) — nhanh hơn hẳn gõ đủ mã dài (Mã Vạch EAN-13 tới 13 số). Khớp ĐÚNG 1 dòng -> tra giá luôn như
  // quét camera; khớp NHIỀU dòng -> bắt buộc người dùng tự chọn đúng mặt hàng (KHÔNG tự ý đoán, tránh
  // hiện NHẦM giá của mặt hàng khác); không khớp gì -> rơi về hành vi cũ (gửi nguyên 6 số làm mã vạch,
  // server/đối tác tự báo không tìm thấy nếu sai thật).
  if (/^\d{6}$/.test(rawInput)) {
    const suffixResult = matchShelfSystemInventoryBySuffix(rawInput);
    if (suffixResult?.candidates) {
      renderPriceCheckSuffixCandidates(rawInput, suffixResult.candidates);
      renderPriceCheckState('SUFFIX_PICKER');
      return;
    }
    if (suffixResult?.unique) {
      return submitPriceCheckForLookup({ maHang: suffixResult.unique.maHang });
    }
  }
  return submitPriceCheckForLookup(resolveShelfPriceCheckLookupCode(rawInput));
}
// renderPriceCheckSuffixCandidates()/selectPriceCheckSuffixCandidate() (11/2026) — danh sách chọn khi 6
// số cuối gõ tay khớp NHIỀU mặt hàng (xem submitPriceCheck()) — mỗi dòng bấm vào tra giá NGAY theo đúng
// Mã Hàng của dòng đó, không cần gõ lại gì thêm.
function renderPriceCheckSuffixCandidates(code, candidates) {
  const codeEl = document.getElementById('pcSuffixCodeShown');
  if (codeEl) codeEl.textContent = code;
  const list = document.getElementById('priceCheckSuffixCandidatesList');
  if (!list) return;
  list.innerHTML = candidates.map(r => `
    <button type="button" data-op="selectPriceCheckSuffixCandidate" data-arg0="${escapeHtml(r.maHang || '')}"
      class="w-full text-left border rounded p-2 hover:bg-cyan-50">
      <div class="font-bold text-gray-800">${escapeHtml(r.tenHang || '(Chưa có tên hàng)')}</div>
      <div class="text-gray-500 text-[11px]">Mã Hàng: ${escapeHtml(r.maHang || '')}${r.maVach ? ` · Mã Vạch: ${escapeHtml(r.maVach)}` : ''}</div>
    </button>
  `).join('');
}
function selectPriceCheckSuffixCandidate(maHang) {
  return submitPriceCheckForLookup({ maHang });
}
// Có mạng thì luôn hỏi giá trực tiếp đối tác; giá lưu trên máy chỉ dùng khi không hỏi được (mất mạng, máy
// chủ/đối tác lỗi hoặc quá 8 giây), kèm ngày lấy giá (12/2026, v32.68 — trước đây đọc giá lưu trên máy trước
// nên nhân viên có thể thấy giá cũ dù đang có mạng).
const PRICE_CHECK_OFFLINE_AFTER_MS = 8000;
async function submitPriceCheckForLookup(lookup) {
  renderPriceCheckState('LOADING');
  const dept = getEffectiveShelfDept();
  const offlineHit = findShelfPriceCatalogOffline(lookup.maHang, lookup.maVach);
  const showError = (text) => {
    if (offlineHit) { renderPriceCheckResult(offlineHit, true); return renderPriceCheckState('RESULT'); }
    document.getElementById('priceCheckErrorText').textContent = text;
    renderPriceCheckState('ERROR');
  };
  const ctrl = new AbortController();
  const timer = offlineHit && setTimeout(() => ctrl.abort(), PRICE_CHECK_OFFLINE_AFTER_MS);
  let res, body;
  try {
    res = await shelfFetch('/api/shelf-stock/price-check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(lookup), signal: ctrl.signal
    });
    if (res.status === 401) return handleSessionExpired();
    body = await res.json().catch((err) => { if (res.ok) throw err; return {}; });
    if (res.ok && !(body && 'maHang' in body)) throw new Error('phản hồi không có giá');
  } catch (err) {
    return showError('⛔ Không thể kết nối tới máy chủ để tra giá');
  } finally { clearTimeout(timer); }
  if (res.status >= 500) return showError(body.error || 'Không tra được giá, vui lòng thử lại');
  if (!res.ok) {
    document.getElementById('priceCheckErrorText').textContent = body.error || 'Không tra được giá, vui lòng thử lại';
    return renderPriceCheckState('ERROR');
  }
  renderPriceCheckResult(body, false);
  renderPriceCheckState('RESULT');
  mergeShelfPriceCatalogOfflineOneResult({ ...body, layLuc: new Date().toISOString() }, dept);
}
function renderPriceCheckResult(data, fromOffline) {
  document.getElementById('pcResultTenHang').textContent = data.tenHang || '(Chưa có tên hàng)';
  const idParts = [`Mã Hàng: ${data.maHang || ''}`];
  if (data.maVach) idParts.push(`Mã Vạch: ${data.maVach}`);
  document.getElementById('pcResultMaHang').textContent = idParts.join(' · ');
  const coKhuyenMai = !!data.coKhuyenMai && typeof data.giaKhuyenMai === 'number';
  const giaApDung = coKhuyenMai ? data.giaKhuyenMai : data.giaThuong;
  document.getElementById('pcResultGiaApDung').textContent = typeof giaApDung === 'number' ? `${giaApDung.toLocaleString('vi-VN')} VNĐ` : '—';
  const donViEl = document.getElementById('pcResultDonViTinh');
  if (donViEl) donViEl.textContent = data.donViTinh && typeof giaApDung === 'number' ? ` / ${data.donViTinh}` : '';
  const strikeEl = document.getElementById('pcResultGiaThuongStrike');
  const badgeEl = document.getElementById('pcResultKhuyenMaiBadge');
  const showStrike = coKhuyenMai && typeof data.giaThuong === 'number';
  strikeEl.textContent = showStrike ? `${data.giaThuong.toLocaleString('vi-VN')} VNĐ` : '';
  strikeEl.classList.toggle('hidden', !showStrike);
  badgeEl.classList.toggle('hidden', !coKhuyenMai);
  // Nói rõ để nhân viên đối chiếu với bảng khuyến mại trên kệ.
  const khongKmEl = document.getElementById('pcResultKhongKm');
  khongKmEl.textContent = fromOffline ? 'Giá thường (theo giá lưu trên máy)'
    : data.chuaHoiDu ? '⚠️ Giá thường — chưa hỏi được hết giá khuyến mại, vui lòng quét lại'
    : 'Giá thường (BRGMART không báo khuyến mại)';
  khongKmEl.classList.toggle('hidden', coKhuyenMai || typeof data.giaThuong !== 'number');
  const capNhatEl = document.getElementById('pcResultCapNhat');
  const capNhatText = data.capNhatLuc ? `Giá đổi lần cuối: ${new Date(data.capNhatLuc).toLocaleString('vi-VN')}` : '';
  const layLuc = data.layLuc || shelfOfflinePriceCatalogCache?.fetchedAt;
  capNhatEl.textContent = fromOffline
    ? `📦 Giá lưu trên máy${layLuc ? `, lấy ngày ${new Date(layLuc).toLocaleDateString('vi-VN')}` : ''} — chưa hỏi được giá mới nhất${capNhatText ? '. ' + capNhatText : ''}`
    : capNhatText;
}

// ===== "🔔 Ngưỡng Tồn" — bổ sung sau Phase 1 MVP (11/2026), THIẾT KẾ LẠI 11/2026 (xem khối
// shelfStockThresholds ở lib/createValidation.js cho đầy đủ bối cảnh). Ngưỡng tồn tối thiểu tính trên
// shelfRecords đã ghi nhận (KHÔNG cần API tồn kho đối tác — xem jobs/shelfStockThresholdAlert.js).
// maHang/maVach/category BẤT BIẾN sau khi tạo — chỉ Sửa được minQuantity/extraRecipientUsernames/active
// (PATCH /api/shelf-stock/thresholds/:id). DÙNG LẠI quyền shelfLocationManage
// (canManageShelfLocationsClient). Người nhận cảnh báo giờ là 4 tầng (3 tầng tự động theo quyền + 1
// tầng "tự thêm thêm" ở đây, picker CHỈ hiện nhân viên siêu thị mình — server re-validate lại, không tin
// riêng lọc phía client). =====
function populateShelfThresholdExtraRecipientsPicker(containerId, initialSelected) {
  const candidates = (DB.users || []).filter(u => u && u.dept === getEffectiveShelfDept() && u.active !== false);
  renderPeopleMultiSelect(containerId, candidates, initialSelected || [], 'stExtraRecipientCheckbox', {});
}
async function submitShelfStockThreshold(e) {
  e.preventDefault();
  if (!canManageShelfLocationsClient(currentUser)) return alert('⛔ Bạn không có quyền quản lý Ngưỡng Tồn!');
  const maHang = document.getElementById('stMaHang').value.trim();
  const maVach = document.getElementById('stMaVach').value.trim();
  const category = document.getElementById('stCategory').value.trim();
  if (!maHang && !maVach && !category) return alert('Vui lòng nhập ít nhất 1 trong 3: Mã Hàng (nội bộ), Mã Vạch, hoặc Ngành Hàng!');
  const minQuantity = Number(document.getElementById('stMinQuantity').value);
  if (!Number.isFinite(minQuantity) || minQuantity < 0) return alert('Ngưỡng tối thiểu không hợp lệ!');
  const extraRecipientUsernames = [...document.querySelectorAll('input.stExtraRecipientCheckbox:checked')].map(cb => cb.value);
  const payload = { maHang, maVach, category, minQuantity, extraRecipientUsernames };
  let newItem;
  try {
    const result = await callCreateAction('shelfStockThresholds', payload);
    newItem = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.shelfStockThresholds.unshift(newItem);
  const idLogLabel = [maHang && `Mã Hàng ${maHang}`, maVach && `Mã Vạch ${maVach}`, category && `Ngành Hàng ${category}`].filter(Boolean).join(', ');
  logSystemAction('SHELF_STOCK_THRESHOLD', 'CREATE', `Thêm ngưỡng tồn [${idLogLabel}, min ${minQuantity}]`, 'SUCCESS', '');
  alert('✅ Đã thêm ngưỡng tồn!');
  document.getElementById('stForm').reset();
  populateShelfThresholdExtraRecipientsPicker('stExtraRecipientsPicker', []);
  renderShelfStockThresholdsList();
}
let editingShelfStockThresholdId = null;
function enterShelfStockThresholdEditMode(id) {
  editingShelfStockThresholdId = Number(id);
  renderShelfStockThresholdsList();
}
function cancelShelfStockThresholdEdit() {
  editingShelfStockThresholdId = null;
  renderShelfStockThresholdsList();
}
async function saveShelfStockThresholdEdit(id) {
  const numId = Number(id);
  const minQuantity = Number(document.getElementById(`stEditMinQuantity_${numId}`).value);
  if (!Number.isFinite(minQuantity) || minQuantity < 0) return alert('Ngưỡng tối thiểu không hợp lệ!');
  const extraRecipientUsernames = [...document.querySelectorAll(`input.stEditExtraRecipientCheckbox_${numId}:checked`)].map(cb => cb.value);
  const active = document.getElementById(`stEditActive_${numId}`).checked;
  try {
    const res = await shelfFetch(`/api/shelf-stock/thresholds/${numId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minQuantity, extraRecipientUsernames, active })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không thể lưu thay đổi'}`);
    const idx = DB.shelfStockThresholds.findIndex(t => t.id === numId);
    if (idx !== -1) DB.shelfStockThresholds[idx] = body.item;
    logSystemAction('SHELF_STOCK_THRESHOLD', 'UPDATE', `Sửa ngưỡng tồn id=${numId}`, 'SUCCESS', '');
  } catch (err) { return alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
  editingShelfStockThresholdId = null;
  renderShelfStockThresholdsList();
}
// classifyShelfThresholdStatus()/computeShelfThresholdTodayTotals() — PHẢI giữ ĐÚNG CÙNG logic với bản
// server (jobs/shelfStockThresholdAlert.js::sumTodaySkuQuantity/sumTodayCategoryQuantity,
// lib/shelfThresholdDigestExcel.js::classifyThresholdStatus, 11/2026 "bôi dòng đấy màu đỏ... bôi dòng
// đấy màu vàng" theo đúng yêu cầu người dùng) — codebase này KHÔNG có module dùng chung giữa client JS
// và server jobs/*.js, nên đây là BẢN SAO có chủ đích tính NGAY trên dữ liệu đã có sẵn ở DB (không gọi
// API riêng) để bảng Ngưỡng Tồn tô màu ngay khi mở màn, không cần đợi email định kỳ. SỬA 1 BÊN NHỚ SỬA
// CẢ 2 BÊN.
// LỖI ĐÃ VÁ (11/2026, cùng lỗi với bản ở trên dòng ~435 — chuỗi "HH:MM:SS D/M/YYYY" bị new Date() hiểu
// nhầm kiểu Mỹ M/D/YYYY, khiến tổng "hôm nay" ở Ngưỡng Tồn luôn ra 0): dùng parseVNDateTime() thay vì
// new Date() thô — mirror ĐÚNG bản vá vừa áp dụng cho jobs/shelfStockThresholdAlert.js::isToday().
function isShelfRecordCreatedToday(dateStr) {
  const d = parseVNDateTime(dateStr) || new Date(dateStr);
  if (isNaN(d.getTime())) return false;
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}
function computeShelfThresholdTodayTotals(threshold) {
  const records = DB.shelfRecords || [];
  const locCategoryById = new Map((DB.shelfLocations || []).map(l => [l.id, l.category || '']));
  let skuTotal = null, categoryTotal = null;
  if (threshold.maHang || threshold.maVach) {
    skuTotal = 0;
    for (const r of records) {
      if (!r || r.dept !== threshold.dept || !isShelfRecordCreatedToday(r.lastScannedAt || r.createdAt)) continue;
      const matchesMaHang = threshold.maHang && r.maHang === threshold.maHang;
      const matchesMaVach = threshold.maVach && r.maVach === threshold.maVach;
      if (matchesMaHang || matchesMaVach) skuTotal += Number(r.quantity) || 0;
    }
  }
  if (threshold.category) {
    categoryTotal = 0;
    const wanted = String(threshold.category).trim().toLowerCase();
    for (const r of records) {
      if (!r || r.dept !== threshold.dept || !isShelfRecordCreatedToday(r.lastScannedAt || r.createdAt)) continue;
      const category = (locCategoryById.get(r.shelfLocationId) || '').toLowerCase();
      if (category === wanted) categoryTotal += Number(r.quantity) || 0;
    }
  }
  return { skuTotal, categoryTotal };
}
// total < minQuantity -> RED; minQuantity <= total < minQuantity*1.1 -> YELLOW ("còn chưa tới 10% nữa
// là chạm ngưỡng", nguyên văn người dùng); còn lại -> GREEN (an toàn, đã có ≥10% đệm).
// FP_EPSILON: PHẢI giữ giống HỆT lib/shelfThresholdDigestExcel.js classifyThresholdStatus() — xem chú
// thích đầy đủ bên đó (bù sai số làm tròn số thực JS tại đúng biên 110%, KHÔNG dùng Math.round vì sẽ làm
// sai các trường hợp số lượng thập phân hợp lệ gần biên).
const SHELF_THRESHOLD_FP_EPSILON = 1e-9;
function classifyShelfThresholdStatus(total, minQuantity) {
  const min = Number(minQuantity) || 0;
  const t = Number(total) || 0;
  if (t < min) return 'RED';
  if (t < min * 1.1 - SHELF_THRESHOLD_FP_EPSILON) return 'YELLOW';
  return 'GREEN';
}
const SHELF_THRESHOLD_STATUS_BADGE = {
  RED: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700">🔴 Dưới ngưỡng</span>',
  YELLOW: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700">🟡 Gần ngưỡng (&lt;10%)</span>',
  GREEN: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-700">🟢 An toàn</span>'
};
const SHELF_THRESHOLD_ROW_BG = { RED: ' bg-red-50', YELLOW: ' bg-amber-50', GREEN: '' };
const SHELF_THRESHOLD_SEVERITY = { RED: 2, YELLOW: 1, GREEN: 0 };

// Bộ lọc "📋 Ngưỡng Tồn" (11/2026, theo yêu cầu người dùng — "đối chiếu báo cáo, ghi nhận và ngưỡng
// tồn... nếu có thông tin trường bên dưới thì nó như là kiểu lọc có thông tin, tìm kiếm là gợi ý") —
// cùng khuôn collapsible filter panel + sdd suggestions đã dùng ở Ghi Nhận/Hạn Sử Dụng, mặc định THU GỌN.
let shelfThresholdFilters = { maHang: '', maVach: '', category: '', status: '' };
let _shelfThresholdFilterCollapsed = true;
function applyShelfThresholdFilterPanelState() {
  const panel = document.getElementById('shelfThresholdFilterPanel');
  const btn = document.getElementById('btnToggleShelfThresholdFilter');
  if (!panel) return;
  panel.classList.toggle('hidden', _shelfThresholdFilterCollapsed);
  if (btn) btn.textContent = _shelfThresholdFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleShelfThresholdFilterPanel() {
  _shelfThresholdFilterCollapsed = !_shelfThresholdFilterCollapsed;
  applyShelfThresholdFilterPanelState();
}
function onShelfThresholdFilterChanged() {
  shelfThresholdFilters = {
    maHang: document.getElementById('stfMaHang')?.value.trim() || '',
    maVach: document.getElementById('stfMaVach')?.value.trim() || '',
    category: document.getElementById('stfCategory')?.value.trim() || '',
    status: document.getElementById('stfStatus')?.value || ''
  };
  renderShelfStockThresholdsList();
}
function clearShelfThresholdFilters() {
  ['stfMaHang', 'stfMaVach', 'stfCategory'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  const statusEl = document.getElementById('stfStatus'); if (statusEl) statusEl.value = '';
  shelfThresholdFilters = { maHang: '', maVach: '', category: '', status: '' };
  renderShelfStockThresholdsList();
}
function shelfThresholdHasActiveFilter() {
  const f = shelfThresholdFilters;
  return !!(f.maHang || f.maVach || f.category || f.status);
}
function shelfThresholdMatchesFilters(t) {
  const f = shelfThresholdFilters;
  if (!shelfThresholdHasActiveFilter()) return true;
  if (!shelfFilterTextMatch(t.maHang, f.maHang)) return false;
  if (!shelfFilterTextMatch(t.maVach, f.maVach)) return false;
  if (!shelfFilterTextMatch(t.category, f.category)) return false;
  if (f.status === 'active' && t.active === false) return false;
  if (f.status === 'inactive' && t.active !== false) return false;
  return true;
}
function renderShelfStockThresholdsList() {
  const tbody = document.getElementById('vhShelfThresholdBody');
  if (!tbody) return;
  const allItems = shelfItemsForOwnStore(DB.shelfStockThresholds);
  sddSetOptions('stfMaHangDropdown', [...new Set(allItems.map(t => t.maHang).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')));
  sddSetOptions('stfMaVachDropdown', [...new Set(allItems.map(t => t.maVach).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')));
  sddSetOptions('stfCategoryDropdown', [...new Set(allItems.map(t => t.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')));
  const items = allItems.filter(shelfThresholdMatchesFilters).sort((a, b) => b.id - a.id);
  const allocByDept = {};
  const salesAllocation = (dept) => (allocByDept[dept] ||= computeShelfSalesAllocationByRecordId(dept, shelfSalesQuantityCache && shelfSalesQuantityCache.byMaHang));
  const idLabel = (t) => [t.maHang ? `Mã Hàng: ${t.maHang}` : null, t.maVach ? `Mã Vạch: ${t.maVach}` : null, t.category ? `Ngành Hàng: ${t.category}` : null].filter(Boolean).join(' / ') || '(thiếu dữ liệu)';
  tbody.innerHTML = items.length ? items.map(t => {
    if (editingShelfStockThresholdId === t.id) {
      return `
    <tr class="border-b bg-cyan-50">
      <td class="p-2 font-semibold">${escapeHtml(idLabel(t))}</td>
      <td class="p-2"><input id="stEditMinQuantity_${t.id}" type="number" min="0" value="${escapeHtml(String(t.minQuantity))}" class="w-24 border p-1 rounded"></td>
      <td class="p-2 text-gray-400 italic text-[11px]" colspan="3">Lưu để cập nhật</td>
      <td class="p-2"><div id="stEditExtraRecipientsPicker_${t.id}" class="border rounded p-1 bg-white"></div></td>
      <td class="p-2"><label class="inline-flex items-center gap-1"><input type="checkbox" id="stEditActive_${t.id}" ${t.active !== false ? 'checked' : ''}> Đang áp dụng</label></td>
      <td class="p-2 whitespace-nowrap">
        <button type="button" data-op="saveShelfStockThresholdEdit" data-arg0="${t.id}" class="text-cyan-700 font-bold hover:underline mr-2">💾 Lưu</button>
        <button type="button" data-op="cancelShelfStockThresholdEdit" class="text-gray-500 hover:underline">Hủy</button>
      </td>
    </tr>`;
    }
    const badge = t.active !== false
      ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-700">Đang áp dụng</span>`
      : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-600">Ngừng dùng</span>`;
    const extraNames = (t.extraRecipientUsernames || []).map(un => {
      const u = (DB.users || []).find(x => x.username === un);
      return u ? (u.name || un) : un;
    }).join(', ');
    const unmigrated = (t.unmigratedExternalEmails || []).length
      ? `<div class="text-amber-600 mt-1">⚠️ Email cũ chưa gắn tài khoản: ${escapeHtml(t.unmigratedExternalEmails.join(', '))}</div>` : '';

    // Tồn Hôm Nay + tô màu dòng (11/2026, "thấp hơn ngưỡng thì bôi đỏ, gần ngưỡng <10% thì bôi vàng") —
    // 1 ngưỡng có thể có CẢ 2 điều kiện (SKU + Ngành Hàng) cùng lúc, mỗi điều kiện hiện riêng 1 dòng nhỏ
    // trong cùng 1 ô; màu NỀN của cả hàng lấy theo điều kiện NẶNG NHẤT (đỏ > vàng > xanh) để không "giấu"
    // 1 điều kiện đang vi phạm chỉ vì điều kiện còn lại an toàn.
    const { skuTotal, categoryTotal } = computeShelfThresholdTodayTotals(t);
    const conditions = [];
    if (skuTotal !== null) conditions.push({ label: 'SKU', total: skuTotal, status: classifyShelfThresholdStatus(skuTotal, t.minQuantity) });
    if (categoryTotal !== null) conditions.push({ label: 'Ngành Hàng', total: categoryTotal, status: classifyShelfThresholdStatus(categoryTotal, t.minQuantity) });
    const worstStatus = conditions.reduce((acc, c) => (SHELF_THRESHOLD_SEVERITY[c.status] > SHELF_THRESHOLD_SEVERITY[acc] ? c.status : acc), 'GREEN');
    const todayCellHtml = conditions.length
      ? conditions.map(c => `<div class="flex items-center gap-1 whitespace-nowrap">${conditions.length > 1 ? `<span class="text-gray-400">${c.label}:</span>` : ''}<b>${escapeHtml(String(c.total))}</b>${SHELF_THRESHOLD_STATUS_BADGE[c.status]}</div>`).join('')
      : '<span class="text-gray-400 italic">—</span>';
    // "Đã Bán"/"Còn Lại" (12/2026, THAM KHẢO — KHÔNG đổi màu Trạng Thái/email cảnh báo, xem ghi chú ở
    // vanHanhSection.html) — đối tác CHỈ trả Số Lượng Bán theo MÃ HÀNG, nên chỉ tính được khi ngưỡng có
    // khai báo Mã Hàng (điều kiện Mã Vạch/Ngành Hàng không tra được, hiện "—").
    let soldTodayCell = '<span class="text-gray-400 italic">—</span>', remainingCell = '<span class="text-gray-400 italic">—</span>';
    const soldRaw = shelfSoldQtyOrNull(shelfSalesQuantityCache && shelfSalesQuantityCache.byMaHang, t.maHang);
    if (soldRaw !== null) {
      const soldToday = Math.max(0, Number(soldRaw) || 0);
      // Dòng đếm lại hôm nay chỉ trừ phần bán sau lúc đếm, giống cột Còn Lại ở Ghi Nhận.
      const counted = (DB.shelfRecords || []).filter(r => r.dept === t.dept && r.maHang === t.maHang && isShelfRecordCreatedToday(r.lastScannedAt || r.createdAt) && r.qtyDropDay === toShelfIsoDateOnly(new Date()));
      let soldFromTotal = soldToday;
      if (counted.length) {
        const alloc = salesAllocation(t.dept);
        // Đúng tập dòng mà skuTotal đã cộng. Dòng không chia được số bán (không có mã hàng, chung mã vạch) thì coi như chưa bán.
        const left = (DB.shelfRecords || []).filter(r => r.dept === t.dept && ((t.maHang && r.maHang === t.maHang) || (t.maVach && r.maVach === t.maVach)) && isShelfRecordCreatedToday(r.lastScannedAt || r.createdAt))
          .reduce((sum, r) => sum + (alloc.get(r.id)?.remainingToday ?? (Number(r.quantity) || 0)), 0);
        soldFromTotal = (skuTotal || 0) - left;
      }
      const remaining = Math.round(((skuTotal || 0) - soldFromTotal) * 1000) / 1000;
      soldTodayCell = `<span class="text-gray-700">${escapeHtml(String(soldToday))}</span>`;
      remainingCell = `<span class="font-semibold ${remaining <= 0 ? 'text-red-700' : 'text-gray-700'}">${escapeHtml(String(remaining))}</span>`;
    }

    return `
    <tr class="border-b${SHELF_THRESHOLD_ROW_BG[worstStatus]}">
      <td class="p-2 font-semibold">${escapeHtml(idLabel(t))}</td>
      <td class="p-2 text-right">${escapeHtml(String(t.minQuantity))}</td>
      <td class="p-2">${todayCellHtml}</td>
      <td class="p-2 text-right">${soldTodayCell}</td>
      <td class="p-2 text-right">${remainingCell}</td>
      <td class="p-2">${extraNames ? escapeHtml(extraNames) : '<span class="text-gray-400 italic">Không có</span>'}${unmigrated}</td>
      <td class="p-2">${badge}</td>
      <td class="p-2"><button type="button" data-op="enterShelfStockThresholdEditMode" data-arg0="${t.id}" class="text-gray-500 hover:underline">Sửa</button></td>
    </tr>`;
  }).join('') : `<tr><td colspan="8" class="p-3 text-center text-gray-400">Chưa khai báo ngưỡng tồn nào</td></tr>`;
  // renderPeopleMultiSelect() GÁN LẠI innerHTML của container đích — phải gọi SAU khi tbody.innerHTML đã
  // dựng xong khung div rỗng ở trên (đúng khuôn 2 bước mọi nơi khác trong app dùng widget này).
  if (editingShelfStockThresholdId !== null) {
    const editing = items.find(t => t.id === editingShelfStockThresholdId);
    if (editing) {
      const candidates = (DB.users || []).filter(u => u && u.dept === editing.dept && u.active !== false);
      renderPeopleMultiSelect(`stEditExtraRecipientsPicker_${editing.id}`, candidates, editing.extraRecipientUsernames || [], `stEditExtraRecipientCheckbox_${editing.id}`, {});
    }
  }
}

// ===== Nhập Excel Ngưỡng Tồn — đọc/xem trước qua routes/shelfStock.js (chỉ đọc, KHÔNG ghi), client tự
// lọc dòng "isNew" rồi gọi callCreateAction('shelfStockThresholds', ...) cho TỪNG dòng (tái dùng dup-
// check/forceOwnDept/validate 1-trong-3 đã có ở lib/createValidation.js) — cùng khuôn Nhập Excel Quầy Kệ
// ở trên, KHÔNG có route "confirm add hàng loạt" riêng. =====
let shelfThresholdImportPreviewItems = [];
async function openShelfThresholdImportModal() {
  document.getElementById('stImportFile').value = '';
  document.getElementById('stImportPreviewWrap').classList.add('hidden');
  shelfThresholdImportPreviewItems = [];
  document.getElementById('stImportModal').classList.remove('hidden');
}
function closeShelfThresholdImportModal() {
  document.getElementById('stImportModal').classList.add('hidden');
}
async function parseShelfThresholdImportFile() {
  const fileInput = document.getElementById('stImportFile');
  if (!fileInput.files.length) return alert('Vui lòng chọn file Excel/CSV!');
  const formData = new FormData();
  formData.append('file', fileInput.files[0]);
  try {
    const res = await shelfFetch('/api/shelf-stock/thresholds/parse-import', { method: 'POST', body: formData });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(`⛔ ${body.error || 'Không đọc được file'}`);
    shelfThresholdImportPreviewItems = body.items || [];
    const tbody = document.getElementById('stImportPreviewBody');
    tbody.innerHTML = shelfThresholdImportPreviewItems.map((it) => `
      <tr class="border-b">
        <td class="p-1.5">${escapeHtml(it.maHang || '')}</td>
        <td class="p-1.5">${escapeHtml(it.maVach || '')}</td>
        <td class="p-1.5 text-gray-500">${escapeHtml(it.category || '')}</td>
        <td class="p-1.5 text-right">${escapeHtml(String(it.minQuantity))}</td>
        <td class="p-1.5">${it.isNew
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-700">Mới</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-600">Đã có — bỏ qua</span>`}</td>
      </tr>`).join('') || `<tr><td colspan="5" class="p-3 text-center text-gray-400">Không có dòng nào</td></tr>`;
    document.getElementById('stImportPreviewWrap').classList.remove('hidden');
  } catch (err) { alert(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
}
async function confirmShelfThresholdImport() {
  const newItems = shelfThresholdImportPreviewItems.filter(it => it.isNew);
  if (!newItems.length) return alert('Không có dòng mới nào để thêm.');
  let added = 0, failed = 0;
  for (const it of newItems) {
    try {
      const result = await callCreateAction('shelfStockThresholds', { maHang: it.maHang, maVach: it.maVach, category: it.category, minQuantity: it.minQuantity });
      DB.shelfStockThresholds.unshift(result.item);
      added++;
    } catch (err) { failed++; }
  }
  logSystemAction('SHELF_STOCK_THRESHOLD', 'IMPORT', `Nhập Excel ngưỡng tồn — thêm ${added}/${newItems.length} dòng`, failed ? 'WARNING' : 'SUCCESS', '');
  alert(failed ? `✅ Đã thêm ${added} ngưỡng tồn, ${failed} dòng lỗi (có thể do trùng tổ hợp Mã Hàng/Mã Vạch/Ngành Hàng).` : `✅ Đã thêm ${added} ngưỡng tồn!`);
  closeShelfThresholdImportModal();
  renderShelfStockThresholdsList();
}

// ===== Cấp lồng thứ 2 trong tab "🏬 Siêu Thị" — Mở mới/Sửa chữa (đổi tên, giữ nguyên logic hiện có) +
// Dự toán/Thực hiện/Nghiệm thu/Báo cáo (mới) — cùng khuôn setTrainingLmsTab(). =====
// activeOperationStoreSubTab KHAI BÁO Ở core.js (không phải ở đây) — updateOperationStoreSubTabVisibility()
// (core.js, gọi từ finishLogin() NGAY SAU đăng nhập, TRƯỚC KHI mở bất kỳ tab nào) đọc/ghi biến này để nhớ
// đúng tab con đã chọn, nên phải có sẵn ngay từ đầu — không thể khai báo ở 1 file module-*.js được nạp
// lười (Hạ tầng: nạp module theo cụm, đợt 7).
function setOperationStoreSubTab(tab) {
  // LỖI ĐÃ VÁ (phát hiện trong đợt rà soát Mục 0 "không bỏ qua bất kỳ subtab nào", 10/2026): cột thứ 3
  // dưới đây là permKind truyền vào canAccessOperationSubTab() — tabKey 'OPEN' KHÔNG khớp permKind thật
  // của hàm đó ('STORE_OPEN', xem core.js), nên trước đây canAccessOperationSubTab(user,'OPEN') luôn rơi
  // vào nhánh return false cuối hàm → nút "Mở Mới" bị ẩn với TẤT CẢ mọi người (kể cả người có đủ quyền
  // operationStoreOpenCreate), từ khi gộp ẩn/hiện+tô màu vào 1 dòng className (v24.69). Thêm cột permKind
  // riêng (giống đúng khuôn updateOperationStoreSubTabVisibility() ngay phía trên) để tránh lặp lại.
  const tabs = [
    ['OPEN', 'vanHanhStoreOpenWrap', 'btnOpStoreSubOpen', 'STORE_OPEN'],
    ['REPAIR', 'vanHanhRepairsWrap', 'btnOpStoreSubRepair', 'REPAIR'],
    ['ESTIMATE', 'opStoreEstimatePanel', 'btnOpStoreSubEstimate', 'ESTIMATE'],
    ['EXECUTION', 'opStoreExecutionPanel', 'btnOpStoreSubExecution', 'EXECUTION'],
    ['ACCEPTANCE', 'opStoreAcceptancePanel', 'btnOpStoreSubAcceptance', 'ACCEPTANCE'],
    ['REPORT', 'opStoreReportPanel', 'btnOpStoreSubReport', 'REPORT']
  ];
  // LỖI ĐÃ VÁ (11/2026, phát hiện qua demo chụp ảnh theo yêu cầu người dùng "tắt quyền sub-tab sâu phải
  // ẩn VÀ chặn luôn, không chỉ ẩn nút"): hàm này TRƯỚC ĐÂY chỉ dùng quyền để tô màu/ẩn NÚT bấm — phần vẽ
  // nội dung bên dưới (renderOperationEstimateList()/renderOperationExecutionList()/...) chạy VÔ ĐIỀU
  // KIỆN theo đúng tham số `tab` truyền vào, không tự kiểm tra lại quyền. 3 nơi gọi thẳng hàm này với 1
  // tab cố định mà KHÔNG qua setVanHanhSubTab('STORE') (nơi DUY NHẤT từng gọi
  // updateOperationStoreSubTabVisibility() để tự sửa trước khi gọi xuống đây) vẫn hiển thị đầy đủ dữ liệu
  // thật dù Mục 0 đã khoá đúng sub-tab đó: submitOperationStoreOpening()/submitOperationRepair() (tự
  // nhảy sang "ESTIMATE" ngay sau khi nộp hồ sơ) và core-approvalhub.js (nút "🔍 Xem" ở Phê Duyệt tập
  // trung cho operationStoreOpenings/operationRepairs). Tự kiểm tra + tự sửa lại `tab` NGAY TẠI ĐÂY
  // (đúng khuôn setCarSubTab()/setMeetingSubTab()/setContractSubTab() — "không tin bất kỳ nơi gọi nào đã
  // kiểm tra quyền hộ", cùng nguyên tắc "server luôn tự xác minh lại" áp cho chính lớp render client) —
  // không còn phụ thuộc updateOperationStoreSubTabVisibility() chạy trước mới an toàn nữa (hàm đó vẫn giữ
  // nguyên, chỉ còn vai trò tô ẩn/hiện nút lúc finishLogin() khi DOM tab này chưa chắc đã tải).
  const found = tabs.find(([key]) => key === tab);
  const stillAllowed = found && canAccessOperationSubTab(currentUser, found[3]);
  if (!stillAllowed) {
    const fallback = tabs.find(([, , , permKind]) => canAccessOperationSubTab(currentUser, permKind));
    tab = fallback ? fallback[0] : null;
  }
  activeOperationStoreSubTab = tab;

  tabs.forEach(([key, wrapId, btnId, permKind]) => {
    const isActive = key === tab;
    document.getElementById(wrapId).classList.toggle('hidden', !isActive);
    const btn = document.getElementById(btnId);
    const visible = canAccessOperationSubTab(currentUser, permKind);
    btn.className = `px-3 py-1 rounded text-xs font-bold ${isActive ? 'bg-emerald-700 text-white' : 'bg-gray-200 text-gray-700'}` + (visible ? '' : ' hidden');
  });

  // Không còn sub-tab nào được phép xem (mọi checkbox Mục 0 liên quan đều đã bị tắt) — mọi khung đã ẩn
  // hết ở vòng lặp trên, dừng luôn, không vẽ nội dung gì (tránh vẽ nhầm dữ liệu của tab vừa bị khoá).
  if (!tab) return;

  if (tab === 'OPEN') {
    renderOperationList('operationStoreOpenings');
    document.getElementById('vsoCode').value = generateOperationStoreOpenCode();
    // Mục C: picker "Người Phụ Trách" (vsoPersonInChargeInput) dùng chung datalist sdd* — phải nạp
    // nguồn gợi ý TRƯỚC khi người dùng gõ, cùng khuôn mọi nơi khác dùng systemUsersDatalist (nơi này
    // trước đây không có ô sdd* nào nên chưa từng cần gọi).
    populateSystemUsersDatalist();
    renderDynamicInputsForModule('OPERATION_STORE_OPEN', 'dynamicFieldsContainer_OPERATION_STORE_OPEN');
  } else if (tab === 'REPAIR') {
    renderOperationList('operationRepairs');
    document.getElementById('vrCode').value = generateOperationRepairCode();
    // Mục C — cùng lý do nhánh 'OPEN' ở trên, cho picker vrPersonInChargeInput.
    populateSystemUsersDatalist();
    renderDynamicInputsForModule('OPERATION_REPAIR', 'dynamicFieldsContainer_OPERATION_REPAIR');
  } else if (tab === 'ESTIMATE') {
    renderOperationEstimateList();
  } else if (tab === 'EXECUTION') {
    renderOperationExecutionList();
  } else if (tab === 'ACCEPTANCE') {
    renderOperationAcceptanceList();
  } else if (tab === 'REPORT') {
    renderOperationStoreReport();
  }
}

// --- Trạng thái hiển thị CHỈ CÒN dùng cho operationOrders (khớp DRAFT/PENDING/APPROVED/REJECTED của
// workflowEngine — luồng Đơn Hàng KHÔNG đụng tới, vẫn giữ nguyên quy trình duyệt cũ). Luồng Nhập/Hủy
// Hàng (AWAITING_RECEIPT/RECEIVED/RECEIPT_CANCELLED) đã TẮT HẲN (11/2026, người dùng xác nhận lại 2 lượt
// liên tiếp — không còn trạng thái riêng cho luồng này nữa, cả Danh Sách/Báo Cáo lẫn badge từng dòng).
// 3 trạng thái cũ này CHỈ còn tồn tại trên dữ liệu LỊCH SỬ (không còn đường tạo mới) — hiện CHUNG 1 badge
// "✅ Đã phê duyệt" với APPROVED (OP_ORDER_APPROVED_FAMILY, định nghĩa ở computeOperationOrderReportStats()
// bên dưới), KHÔNG còn 3 nhãn/màu riêng như trước. ---
function operationStatusBadge(o) {
  if (o.status === 'DRAFT') return `<span class="badge-warning">✏️ Cần bổ sung — chờ sửa lại</span>`;
  // "bước đã làm/tổng bước" (11/2026, yêu cầu người dùng) — xem chú thích tại
  // getWorkflowStepProgress()/workflowStepProgressText() (core.js). 3 trạng thái cũ AWAITING_RECEIPT/
  // RECEIVED/RECEIPT_CANCELLED ở dưới đều NẰM SAU khi quy trình duyệt đã xong hẳn (APPROVED cũ) nên
  // không cần ratio — chỉ APPROVED/REJECTED/đang duyệt dở mới cần.
  const isApprovedFamily = o.status === 'APPROVED' || o.status === 'AWAITING_RECEIPT' || o.status === 'RECEIVED' || o.status === 'RECEIPT_CANCELLED';
  const effectiveStatus = isApprovedFamily ? 'APPROVED' : o.status;
  const stepRatioText = workflowStepProgressText(resolveOperationOrderWorkflowConfigForItemClient(o), o.currentStep, effectiveStatus);
  if (isApprovedFamily) return `<span class="badge-success">✅ Đã phê duyệt${stepRatioText ? ` (${stepRatioText})` : ''}</span>`;
  if (o.status === 'REJECTED') return `<span class="badge-danger">❌ Từ chối${stepRatioText ? ` (bước ${stepRatioText})` : ''}</span>`;
  return `<span class="badge-info">⏳ Bước ${stepRatioText}</span>`;
}
// Quần thể được phép Nhập Hàng/Hủy Nhập ở sub-tab "🧾 Duyệt Nhập/Hủy Đơn Hàng" — MIRROR đúng
// lib/recordActions.js isApproverForOperationOrderReceipt() (server luôn tự kiểm lại, đây chỉ là lớp UI
// ẩn/hiện) — TÁCH RIÊNG hoàn toàn khỏi quần thể duyệt/từ chối đơn hàng nội bộ (đã đổi từ đợt "Duyệt
// Nhập/Hủy Đơn Hàng tập trung", KHÔNG còn dùng chung isApproverForDeptWorkflow() như trước).
// DH-09: mirror ĐÚNG lib/recordActions.js isApproverForOperationOrderReceipt() — KHÔNG dùng scopeAllows()
// chung (có nhánh dept-fallback sai cho quyền này, xem chú thích đầy đủ ở hàm server).
// ĐỢT "Tách quyền Duyệt Nhập/Hủy Đơn Hàng HO/Siêu Thị" (10/2026): operationOrderReceiptManage cũ đã tách
// thành operationOrderReceiptManageHO (boolean) + operationOrderReceiptManageStore ({all, depts[]}) — mirror
// ĐÚNG logic tương thích ngược ở server (đọc field mới trước, rơi về field cũ nếu field mới chưa tồn tại).
// PHÁT HIỆN ở đợt audit chuyên sâu lần 3: hàm này trước đây LUÔN đọc thẳng biến toàn cục `currentUser`,
// bỏ qua tham số `user` mà getMyPendingApprovals(user) ở core-approvalhub.js truyền vào — khiến mục "Chờ
// Nhập Hàng" không bao giờ vào đúng danh sách chờ duyệt của người được phân quyền khi hàm đó được gọi
// với 1 user khác currentUser hiện tại. Thêm tham số `user` tuỳ chọn, mặc định currentUser để 2 lời gọi
// cũ (không truyền `user`, tự đọc currentUser) không đổi hành vi.
function canManageOperationOrderReceiptClient(o, user = currentUser) {
  if (user?.perms?.admin) return true;
  const perms = user?.perms || {};
  const legacy = perms.operationOrderReceiptManage;
  if (o.orderLocationType === 'HO') {
    if (perms.operationOrderReceiptManageHO !== undefined) return !!perms.operationOrderReceiptManageHO;
    return !!(legacy?.all || (Array.isArray(legacy?.depts) && legacy.depts.includes('HO')));
  }
  const scope = perms.operationOrderReceiptManageStore !== undefined ? perms.operationOrderReceiptManageStore : legacy;
  if (scope?.all) return true;
  return !!(Array.isArray(scope?.depts) && scope.depts.includes(o.dept));
}

// Đổ danh sách "Nơi Nhận" (siêu thị/kho) cho ô lọc — dùng chung cho cả Danh Sách (filterLocationOperationOrder)
// lẫn Báo Cáo (opReportFilterLocation). Nguồn: GIÁ TRỊ THỰC TẾ ĐÃ CÓ trong operationOrders
// (receivingLocationName, free-text đọc từ PDF NCC — KHÔNG đối chiếu DB.stores/"Danh Mục Siêu Thị" vì
// field này chưa từng được validate khớp danh mục đó lúc tạo, xem lib/createValidation.js
// operationOrders.extraValidate chỉ .trim(); dùng DB.stores làm nguồn dropdown rất dễ khiến bộ lọc
// "không khớp gì cả" nếu tên PDF parse ra khác cách viết trong danh mục) — dropdown vì vậy CHỈ liệt kê
// tên nào ĐANG THỰC SỰ xuất hiện trong `scopedList` (đã lọc quyền xem trước khi truyền vào đây), tránh
// lộ tên nơi nhận của hồ sơ người dùng không thấy được. Giữ lại lựa chọn đang chọn nếu vẫn còn hợp lệ
// trong danh sách mới (khớp quy ước repopulateReportsDeptFilterOptions() ở module-baocaoquantri.js).
function populateOperationOrderLocationOptions(scopedList, selectId) {
  const el = document.getElementById(selectId);
  if (!el) return;
  const prevValue = el.value;
  const names = Array.from(new Set((scopedList || []).map(o => (o.receivingLocationName || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'vi'));
  el.innerHTML = `<option value="">-- Tất cả nơi nhận --</option>` + names.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
  if (names.includes(prevValue)) el.value = prevValue;
}

// --- Vòng đời "dự án nhỏ" operationStoreOpenings/operationRepairs (yêu cầu người dùng, đợt "Danh Mục
// Đầu Tư + bỏ Tạo Kỳ") — PHẢI giữ giống hệt bản mirror server computeOperationRecordStageStatus()/
// OPERATION_STAGE_LABELS ở lib/recordActions.js (2 cài đặt độc lập, xem quy ước ở đầu lib/workflowEngine.js).
// KHÔNG lưu thành field riêng — tính lại từ status/estimateStatus/estimateItems/useConfirmStatus + danh
// sách work items hiện có trong DB.operationWorkItems mỗi lần cần hiển thị, tránh nguy cơ lệch dữ liệu.
const OPERATION_STAGE_LABELS = {
  LAP: 'Hồ sơ đã lập',
  DANH_MUC_DAU_TU: 'Đã lập danh mục đầu tư',
  DANH_SACH_CONG_VIEC: 'Đã lập danh sách công việc',
  NGHIEM_THU: 'Đã nghiệm thu',
  DONG_HO_SO: 'Đóng hồ sơ và đưa vào sử dụng',
  // CANCELLED (A2, 11/2026, yêu cầu QA "có chức năng xóa/hủy Đề xuất") — CHỈ operationRepairs hiện có
  // nút Hủy (xem cancelOperationRecord(), lib/recordActions.js); operationStoreOpenings chưa mở tính
  // năng này nhưng field status dùng CHUNG nên khai báo nhãn/badge ở đây để không lặp code nếu mở sau.
  CANCELLED: 'Đã hủy'
};
function computeOperationRecordStageStatusClient(record, items) {
  // CANCELLED override TRƯỚC MỌI nhánh khác (kể cả đã có DMĐT/công việc dở dang) — hồ sơ đã hủy không
  // còn ở vòng đời bình thường nữa, PHẢI giữ giống hệt thứ tự ưu tiên ở bản mirror server
  // computeOperationRecordStageStatus() (lib/recordActions.js).
  if (record?.status === 'CANCELLED') return 'CANCELLED';
  if (record?.useConfirmStatus === 'CONFIRMED') return 'DONG_HO_SO';
  const list = items || [];
  if (list.length > 0 && list.every(w => w.status === 'DA_NGHIEM_THU')) return 'NGHIEM_THU';
  if (list.length > 0) return 'DANH_SACH_CONG_VIEC';
  if (record?.estimateStatus === 'APPROVED' && (record?.estimateItems || []).length > 0) return 'DANH_MUC_DAU_TU';
  return 'LAP';
}
function operationRecordStageStatus(kind, o) {
  return computeOperationRecordStageStatusClient(o, getOperationWorkItemsForRecord(kind, o.id));
}
const OPERATION_STAGE_BADGE_CLASS = {
  LAP: 'bg-gray-100 text-gray-700',
  DANH_MUC_DAU_TU: 'bg-cyan-100 text-cyan-800',
  DANH_SACH_CONG_VIEC: 'bg-amber-100 text-amber-800',
  NGHIEM_THU: 'bg-emerald-100 text-emerald-800',
  DONG_HO_SO: 'bg-indigo-100 text-indigo-800',
  CANCELLED: 'bg-red-100 text-red-700 line-through'
};
function operationStageBadge(stageKey) {
  return `<span class="px-2 py-0.5 rounded font-bold text-xs ${OPERATION_STAGE_BADGE_CLASS[stageKey] || 'bg-gray-100 text-gray-700'}">${escapeHtml(OPERATION_STAGE_LABELS[stageKey] || stageKey)}</span>`;
}

function canCreateOperationOrderClient(user) { return !!(user?.perms?.admin || user?.perms?.operationOrderCreate); }
function canCreateOperationStoreOpeningClient(user) { return !!(user?.perms?.admin || user?.perms?.operationStoreOpenCreate); }
function canCreateOperationRepairClient(user) { return !!(user?.perms?.admin || user?.perms?.operationRepairCreate); }

// Người Phụ Trách (operationStoreOpenings/operationRepairs) — ô chọn tài khoản hệ thống thật, cùng
// khuôn resolveOwiAcceptorInput() (Kỳ Thực Hiện > Thực hiện, single-select): input text hiển thị
// "Tên — (username)" (chọn qua sdd*/systemUsersDatalist), hidden input lưu ĐÚNG username để gửi server.
function resolveVsoPersonInChargeInput(rawValue) {
  const m = rawValue.match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('vsoPersonInChargeUsername').value = m ? m[2].trim() : '';
}
function resolveVrPersonInChargeInput(rawValue) {
  const m = rawValue.match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('vrPersonInChargeUsername').value = m ? m[2].trim() : '';
}

// --- Bảng nhiều hạng mục cho Đơn Hàng (operationOrders.items[]) — cùng khuôn officeItems/renderOfficeItemsTable() ---
// productCode/barcode/qtyReceived: 3 cột MỚI (đợt "Đọc PDF Đơn Hàng tự động điền form") — Mã hàng/Mã
// vạch/Thực nhận đọc được từ phiếu đặt hàng NCC (xem parsePoLinesToFields() bên dưới), TÙY CHỌN, không
// bắt buộc nhập tay — người dùng vẫn thêm dòng/nhập tay bình thường như trước nếu không upload PDF.
let operationOrderItems = [];
// Khoá sửa sau khi import PDF (yêu cầu mới) — ngay sau khi handleOperationOrderPdfUpload() tự điền form
// thành công, tránh gõ đè nhầm số liệu đã đọc đúng từ phiếu NCC. Mở lại qua nút "🔄 Nhập Lại Từ Đầu"
// (resetOperationOrderPoLock(), chỉ xoá cờ khoá + tệp PDF, GIỮ các field khác đã gõ) hoặc "↺ Làm Mới"
// toàn form (resetOperationOrderForm() đã có sẵn). Thuần UI convenience — server KHÔNG validate lại việc
// field khoá có bị đổi hay không (extraValidate vẫn chạy y hệt như trước, lib/createValidation.js).
let operationOrderPoLocked = false; // true nếu ÍT NHẤT 1 field đang khoá — chỉ dùng để hiện/ẩn nút mở khoá
let operationOrderItemsLocked = false; // bảng hạng mục khoá RIÊNG (chỉ khi PDF thực sự đọc được ≥1 hạng mục)
// Field đọc được từ PDF (poFillField()/poFillMoneyField() ở handleOperationOrderPdfUpload()) ánh xạ ->
// đúng tên field trong kết quả parsePoLinesToFields() — KHÔNG gồm voTitle/voSupplier (chỉ điền 1 PHẦN,
// có điều kiện — vẫn luôn sửa tự do) hay voNote (không do PDF cung cấp).
const OPERATION_ORDER_PO_FIELD_TO_KEY = {
  voPoNumber: 'poNumber', voOrderDate: 'orderDate', voDeliveryDate: 'deliveryDate',
  voOrdererName: 'ordererName', voStationCode: 'stationCode', voSupplierCode: 'supplierCode',
  voSupplierTaxCode: 'supplierTaxCode', voReceivingLocationCode: 'receivingLocationCode',
  voReceivingLocationName: 'receivingLocationName', voDeliveryAddress: 'deliveryAddress',
  voDiscountAmount: 'discountAmount', voVatAmount: 'vatAmount',
  voAfterDiscountAmount: 'afterDiscountAmount', voPaymentTotalAmount: 'paymentTotalAmount'
};
// parsedFields: object trả về từ parsePoLinesToFields() vừa đọc được — CHỈ khoá ĐÚNG field nào PDF thực
// sự đọc ra giá trị (khác rỗng); field PDF không có ở 1 phiếu cụ thể (VD thiếu "Ngày Giao") vẫn để
// trống + sửa tự do được, không khoá nhầm 1 ô trống không ai điền nổi. Truyền falsy để MỞ khoá toàn bộ
// (resetOperationOrderPoLock()/resetOperationOrderForm()).
function applyOperationOrderPoLock(parsedFields) {
  operationOrderPoLocked = !!parsedFields;
  Object.entries(OPERATION_ORDER_PO_FIELD_TO_KEY).forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const fieldLocked = !!(parsedFields && parsedFields[key]);
    el.readOnly = fieldLocked;
    el.classList.toggle('bg-gray-100', fieldLocked);
    el.classList.toggle('cursor-not-allowed', fieldLocked);
  });
  operationOrderItemsLocked = !!(parsedFields && Array.isArray(parsedFields.items) && parsedFields.items.length > 0);
  const addBtn = document.querySelector('[data-op="addOperationOrderItemRow"]');
  if (addBtn) addBtn.classList.toggle('hidden', operationOrderItemsLocked);
  const unlockBtn = document.getElementById('btnOperationOrderPoUnlock');
  if (unlockBtn) unlockBtn.classList.toggle('hidden', !operationOrderPoLocked);
  renderOperationOrderItemsTable();
}
// Nút nhỏ "🔄 Nhập Lại Từ Đầu" — chỉ xoá cờ khoá + tệp PDF đã chọn (KHÔNG reset toàn form như "↺ Làm
// Mới"), cho phép chọn lại 1 file PDF khác hoặc chuyển sang gõ tay tự do mà không mất phần đã nhập ở
// Tiêu Đề/Nhà Cung Cấp/Ghi Chú/hạng mục đã sửa tay thêm.
function resetOperationOrderPoLock() {
  clearSingleFileInput('voFile', 'voFileChip');
  document.getElementById('voPdfParseStatus')?.classList.add('hidden');
  applyOperationOrderPoLock(null);
}
function addOperationOrderItemRow() {
  operationOrderItems.push({ name: '', unit: '', qty: 0, unitPrice: 0, note: '', productCode: '', barcode: '', qtyReceived: null });
  renderOperationOrderItemsTable();
}
function removeOperationOrderItemRow(idx) {
  operationOrderItems.splice(idx, 1);
  renderOperationOrderItemsTable();
}
function updateOperationOrderItemField(idx, field, value) {
  if (!operationOrderItems[idx]) return;
  if (field === 'qty' || field === 'qtyReceived') operationOrderItems[idx][field] = value === '' ? (field === 'qtyReceived' ? null : 0) : (parseFloat(value) || 0);
  else if (field === 'unitPrice') operationOrderItems[idx][field] = Number(String(value || '').replace(/\D/g, '')) || 0;
  else operationOrderItems[idx][field] = value;
  const amountCell = document.getElementById(`operationOrderItemAmount_${idx}`);
  if (amountCell) amountCell.innerText = ((operationOrderItems[idx].qty || 0) * (operationOrderItems[idx].unitPrice || 0)).toLocaleString('vi-VN');
  recalcOperationOrderItemsTotal();
}
function recalcOperationOrderItemsTotal() {
  const total = operationOrderItems.filter(it => (it.name || '').trim() && it.qty > 0).reduce((sum, it) => sum + (it.qty || 0) * (it.unitPrice || 0), 0);
  const el = document.getElementById('operationOrderItemsTotalDisplay');
  if (el) el.innerText = total.toLocaleString('vi-VN');
  return total;
}
function renderOperationOrderItemsTable() {
  const tbody = document.getElementById('operationOrderItemsTableBody');
  if (!tbody) return;
  // operationOrderItemsLocked (yêu cầu mới): TOÀN BỘ bảng hạng mục khoá lại khi PDF thực sự đọc được
  // ≥1 hạng mục — "Thực nhận"/"Ghi chú" của từng dòng KHÔNG khoá (không do PDF cung cấp, xem
  // parsePoLinesToFields()/OPERATION_ORDER_PO_FIELD_TO_KEY ở trên).
  const lockAttr = operationOrderItemsLocked ? 'readonly' : '';
  const lockCls = operationOrderItemsLocked ? 'bg-gray-100 cursor-not-allowed' : '';
  tbody.innerHTML = operationOrderItems.map((it, idx) => `
    <tr>
      <td class="border p-1 text-center">${idx + 1}</td>
      <td class="border p-1"><input value="${escapeHtml(it.name)}" data-op-input="updateOperationOrderItemField" data-idx="${idx}" data-field="name" ${lockAttr} class="w-full border-0 p-0.5 text-xs focus:outline-none ${lockCls}" placeholder="Tên hàng"></td>
      <td class="border p-1"><input value="${escapeHtml(it.productCode || '')}" data-op-input="updateOperationOrderItemField" data-idx="${idx}" data-field="productCode" ${lockAttr} class="w-full border-0 p-0.5 text-xs focus:outline-none ${lockCls}" placeholder="Mã hàng"></td>
      <td class="border p-1"><input value="${escapeHtml(it.barcode || '')}" data-op-input="updateOperationOrderItemField" data-idx="${idx}" data-field="barcode" ${lockAttr} class="w-full border-0 p-0.5 text-xs focus:outline-none ${lockCls}" placeholder="Mã vạch"></td>
      <td class="border p-1"><input value="${escapeHtml(it.unit)}" data-op-input="updateOperationOrderItemField" data-idx="${idx}" data-field="unit" ${lockAttr} class="w-full border-0 p-0.5 text-xs focus:outline-none ${lockCls}" placeholder="Cái/Bộ..."></td>
      <td class="border p-1"><input type="number" value="${it.qty || ''}" data-op-input="updateOperationOrderItemField" data-idx="${idx}" data-field="qty" ${lockAttr} class="w-full border-0 p-0.5 text-xs focus:outline-none ${lockCls}"></td>
      <td class="border p-1"><input type="number" value="${it.qtyReceived ?? ''}" data-op-input="updateOperationOrderItemField" data-idx="${idx}" data-field="qtyReceived" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Thực nhận"></td>
      <td class="border p-1"><input type="text" inputmode="numeric" value="${formatMoneyDisplay(it.unitPrice)}" data-op-input="updateOperationOrderItemField" data-idx="${idx}" data-field="unitPrice" ${lockAttr} class="w-full border-0 p-0.5 text-xs focus:outline-none money-input ${lockCls}"></td>
      <td class="border p-1 text-right font-semibold" id="operationOrderItemAmount_${idx}">${((it.qty || 0) * (it.unitPrice || 0)).toLocaleString('vi-VN')}</td>
      <td class="border p-1"><input value="${escapeHtml(it.note)}" data-op-input="updateOperationOrderItemField" data-idx="${idx}" data-field="note" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Ghi chú"></td>
      <td class="border p-1 text-center">${operationOrderItemsLocked ? '' : `<button type="button" data-op="removeOperationOrderItemRow" data-idx="${idx}" class="text-red-600 font-bold hover:text-red-800" title="Xoá dòng">✕</button>`}</td>
    </tr>
  `).join('');
  recalcOperationOrderItemsTotal();
}

// generateHcrcCode() giờ cần thêm mã phòng (định dạng thống nhất HCRC-<mã phòng>-<abbr>-<số thứ tự>,
// xem module-tailieu.js) — cả 3 module Vận Hành đều forceOwnDept: true (lib/createValidation.js), không
// có ô chọn phòng ban riêng trên form -> luôn dùng currentUser.dept.
// Tách mã ST/HO (10/2026, yêu cầu người dùng — 2 kênh trước đây dùng CHUNG 1 dãy số DH-001, DH-002...
// không phân biệt được đơn Siêu Thị hay HO chỉ nhìn vào mã). Hậu tố nằm NGAY trong moduleAbbr truyền cho
// generateHcrcCode() nên mỗi kênh tự có dãy số riêng (computeNextHcrcSeq() đếm theo TOÀN BỘ prefix
// `HCRC-<dept>-<moduleAbbr>-`) — không cần sửa thuật toán đếm. Mặc định 'ST' khi activeOperationOrderSubTab
// không phải 'HO' (bao gồm cả lúc mở tab con REPORT/RECEIPT — vô hại vì form tạo đơn ẩn ở 2 tab đó).
function generateOperationOrderCode() {
  const suffix = activeOperationOrderSubTab === 'HO' ? 'HO' : 'ST';
  return generateHcrcCode(DB.operationOrders, getDeptAbbr(currentUser.dept), `${OPERATION_KIND_META.operationOrders.codeAbbr}-${suffix}`);
}
function generateOperationStoreOpenCode() { return generateHcrcCode(DB.operationStoreOpenings, getDeptAbbr(currentUser.dept), OPERATION_KIND_META.operationStoreOpenings.codeAbbr); }
function generateOperationRepairCode() { return generateHcrcCode(DB.operationRepairs, getDeptAbbr(currentUser.dept), OPERATION_KIND_META.operationRepairs.codeAbbr); }

// Đóng/mở khối "Chi Tiết Từ Phiếu Đặt Hàng" (#operationOrderPoDetailsBox) — mặc định MỞ (auto-fill điền
// vào đây, người dùng cần thấy ngay để kiểm tra), bấm nút để thu gọn nếu không cần dùng tới các field
// này (đặt hàng không kèm PDF, nhập tay tối thiểu title/supplier/items như trước).
// Xem trước quy trình duyệt đơn hàng. KHÔNG theo phòng ban: mức (tier) suy ra từ chính giá trị đơn
// đang nhập dở trên form — dựng 1 object tạm đúng 3 field mà
// resolveOperationOrderWorkflowConfigForItemClient() (core.js) cần, để không nhân bản lại ranh giới mức
// ở đây. amount tính y hệt server (tổng SL × Đơn giá các hạng mục hợp lệ, xem
// recalcOperationOrderItemsTotal() + operationOrders.extraValidate ở lib/createValidation.js).
function previewOperationOrderWorkflow() {
  if (activeOperationOrderSubTab !== 'STORE' && activeOperationOrderSubTab !== 'HO') {
    return alert('Vui lòng chọn đúng sub-tab "Đặt Hàng Tại Siêu Thị"/"Đặt Hàng Tại HO" trước khi xem quy trình!');
  }
  const amount = recalcOperationOrderItemsTotal();
  const paymentTotalAmount = getMoneyValue(document.getElementById('voPaymentTotalAmount'));
  if (!amount && !paymentTotalAmount) {
    return alert('Vui lòng nhập ít nhất 1 hạng mục (có Số lượng và Đơn giá) để xác định mức giá trị áp dụng quy trình!');
  }
  // dept: đơn STORE luôn forceOwnDept (lib/createValidation.js) nên siêu thị của đơn LUÔN là
  // currentUser.dept — cần gán ở đây để resolveOperationOrderWorkflowConfigForItemClient() (core.js)
  // tính đúng người duyệt theo Quy Trình Hỗn Hợp (đợt 10/2026, trước đây bản nháp không cần field này vì
  // approver hiện thẳng nguyên tierMap chưa lọc theo siêu thị).
  const draft = { orderLocationType: activeOperationOrderSubTab, amount, paymentTotalAmount, dept: currentUser.dept };
  const effectiveAmount = computeOperationOrderAmountClient(draft);
  const tier = computeOperationOrderTierClient(activeOperationOrderSubTab, effectiveAmount);
  // "Nhóm Phê Duyệt Cuối" (10/2026) — moduleKey khớp đúng orderLocationType (STORE -> OPERATION_ORDER_STORE,
  // HO -> OPERATION_ORDER_HO), nối thêm các bước đã chọn trên form (nếu có) vào bản xem trước.
  const extraModuleKey = activeOperationOrderSubTab === 'STORE' ? 'OPERATION_ORDER_STORE' : 'OPERATION_ORDER_HO';
  const wfConfig = appendExtraApprovalLayersForPreview(resolveOperationOrderWorkflowConfigForItemClient(draft), extraModuleKey);
  openGenericWorkflowPreviewModal(
    `🔍 Xem Trước Quy Trình Phê Duyệt Đơn Hàng (${OPERATION_ORDER_SUBTAB_LABELS[activeOperationOrderSubTab]})`,
    `Giá trị tạm tính: ${effectiveAmount.toLocaleString('vi-VN')} VNĐ — Mức áp dụng: ${operationOrderTierLabel(activeOperationOrderSubTab, tier)}`,
    wfConfig,
    `Mức "${operationOrderTierLabel(activeOperationOrderSubTab, tier)}" chưa được cấu hình quy trình phê duyệt đơn hàng.`
  );
}

function toggleOperationOrderPoDetailsBox(btn) {
  const box = document.getElementById('operationOrderPoDetailsBox');
  if (!box) return;
  box.classList.toggle('hidden');
  if (btn) btn.innerText = btn.innerText.replace(/^[▾▸]/, box.classList.contains('hidden') ? '▸' : '▾');
}

// ==========================================
// ĐỌC PDF ĐƠN HÀNG TỰ ĐỘNG ĐIỀN FORM (đợt "operationOrders PDF autofill")
// ==========================================
// Áp dụng cho ĐÚNG 1 mẫu phiếu đặt hàng của NCC hiện đang dùng (người dùng xác nhận "chỉ từ 1 hệ thống
// NCC") — KHÔNG cố tổng quát hoá cho định dạng/NCC khác. PDF nguồn dùng phông chữ Việt kiểu cũ (họ
// TCVN3/.VnTime — dấu câu chữ Việt nằm ở dải mã 0xA0-0xFF) mà KHÔNG có bảng ToUnicode CMap đúng trong
// PDF, nên lớp text mà PDF.js getTextContent() trích ra bị "mojibake" (ký tự SAI bảng mã, không phải
// thiếu dữ liệu) — VD ký tự thô 'μ' luôn có nghĩa là 'à', '§' luôn là 'Đ', v.v. 3 bảng dưới đây build
// bằng cách đối chiếu ký tự-theo-ký-tự văn bản gốc đúng với văn bản PDF.js trích ra (xem 120HT_PO.pdf
// mẫu người dùng cung cấp) — hoàn toàn xác định (deterministic), áp lại đúng cho mọi PDF cùng mẫu.
//
// PO_CHAR_FIXED_MAP: ký tự thô -> ký tự đúng CỐ ĐỊNH (đã bao gồm đúng hoa/thường, phông TCVN3 dùng mã
// RIÊNG cho chữ hoa/thường nên không cần đoán ngữ cảnh).
const PO_CHAR_FIXED_MAP = {
  '¦': 'Ư', '§': 'Đ', '¨': 'ă', '©': 'â', 'ª': 'ê', '«': 'ô', '¬': 'ơ',
  '®': 'đ', '·': 'ã', '¾': 'ắ', 'Ç': 'ầ', 'È': 'ẩ', 'Ê': 'ấ', 'Ë': 'ậ',
  'Ì': 'è', 'Î': 'ẻ', 'Ï': 'ẽ', 'Ò': 'ề', 'Ó': 'ể', 'Ô': 'ễ', 'Ö': 'ệ',
  'Ø': 'ỉ', 'Ý': 'í', 'Þ': 'ị', 'ß': 'ò', 'á': 'ỏ', 'å': 'ồ', 'é': 'ộ',
  'ï': 'ù', 'ñ': 'ủ', 'ò': 'ũ', 'ó': 'ú', 'ô': 'ụ', 'õ': 'ừ', 'ø': 'ứ', 'ù': 'ự',
  // 5 ký tự thêm (10/2026, đối chiếu mẫu PDF "HD mua chung" người dùng cung cấp — CÙNG họ phông
  // TCVN3/.VnTime, chỉ khác ký tự chưa từng gặp ở mẫu 1): 'í':'ớ' (vd "víi"->"với"), '»':'ằ' (vd
  // "B»ng"->"Bằng"), 'ö':'ử' (vd "Tö"->"Tử" trong "Quốc Tử Giám"), 'Ñ':'ẹ' (vd "kÑp"->"kẹp"), '÷':'ữ'
  // (vd "s÷a"->"sữa"). Không đụng 35 ký tự đã có ở trên — chỉ bổ sung mã MỚI, không đổi mã cũ.
  'í': 'ớ', '»': 'ằ', 'ö': 'ử', 'Ñ': 'ẹ', '÷': 'ữ',
  // 2 ký tự thêm (11/2026, báo cáo người dùng "phông chữ sai khi import" — mẫu "Đơn giao qua Hàng Trống
  // (HO)", CÙNG họ phông TCVN3/.VnTime, chỉ xuất hiện ở tên hàng hoá/sản phẩm chưa từng gặp ở 2 mẫu
  // trước): '×':'ì' (vd "M×"->"Mì" trong "Paldo_Mì trộn tương đen..."), 'ú':'ỳ' (vd "Mú"->"Mỳ" — 1 số
  // tên sản phẩm dùng biến thể chính tả "Mỳ" thay vì "Mì"). Không đụng các ký tự cũ.
  '×': 'ì', 'ú': 'ỳ',
  // 36 ký tự thêm (11/2026, người dùng tự xác định + kiểm chứng THẬT gốc rễ lỗi: toàn bộ các ký tự lỗi
  // đã ghi nhận ở trên ĐỀU khớp 100% với quy luật "byte TCVN3 (TCVN5712-1:1993, dân gian gọi 'font ABC')
  // bị hệ thống đọc nhầm sang CP1252/Latin-1" — xác nhận lại bằng cách mã hoá từng ký tự ĐÚNG sang
  // TCVN5712-1 (qua `iconv -f UTF-8 -t TCVN5712-1`) rồi đọc ngược lại bằng CP1252, khớp khít 54/55 ký tự
  // đã có ở 3 bảng PO_CHAR_FIXED_MAP/PO_CHAR_CASE_MAP (54/55 — có đúng 1 ngoại lệ 'μ':'à' không theo quy
  // luật byte đơn thuần, PDF.js tự đoán font theo cách khác, giữ nguyên trong PO_CHAR_CASE_MAP không
  // đụng). Từ đó DỰNG TRỌN dải byte 0xA0-0xFF còn lại (không chỉ đợi gặp lỗi mới mới vá từng ký tự một)
  // bằng CHÍNH `iconv` (KHÔNG tự viết bảng giải mã tay — rủi ro sai sót, đã xác nhận với người dùng), rồi
  // ĐỐI CHIẾU THẬT với 1 file PDF "Đơn giao qua Hàng Trống (HO)" MỚI người dùng cung cấp (khác bản đã có
  // ở tests/fixtures/operation-order-po-sample-3-ho.pdf, đủ nội dung HƠN NHIỀU — địa chỉ/tên khách hàng/
  // ghi chú cuối phiếu, không chỉ tên hàng hoá) — xác nhận ĐÚNG 100% cho MỌI field dữ liệu thật trên
  // phiếu (không chỉ 1-2 ký tự lẻ tẻ như các đợt trước), xem tests/test-operation-order-pdf-ho-fullfont.js
  // và tests/fixtures/operation-order-po-sample-4-ho.pdf (fixture MỚI). CỐ Ý LOẠI TRỪ 6 byte sau, KHÔNG
  // thêm vào bảng này dù `iconv` giải mã "đúng chuẩn" TCVN3: 5 byte giải mã ra DẤU THANH RỜI (combining
  // mark Unicode, VD U+0300/U+0309 — không phải 1 ký tự chữ cái hoàn chỉnh, ghép thẳng vào bảng này sẽ
  // chèn 1 dấu vô hình đứng SAU ký tự gốc thay vì ghép ĐÚNG vào đúng nguyên âm đứng trước — CHƯA gặp
  // trong bất kỳ mẫu PDF thật nào nên chưa viết xử lý ghép dấu riêng, cứ để nguyên hiện ký tự lạ còn hơn
  // tự suy đoán sai cách ghép khi chưa có PDF thật để đối chiếu) và byte 0xAD (giải mã ra 'ư' nhưng
  // CP1252 coi là "soft hyphen" — ký tự định dạng vô hình, PDF.js thường KHÔNG trả ra byte này ở
  // `item.str` dù có thật trong PDF nguồn — đây CHÍNH LÀ lý do 'ư' hay "biến mất hẳn" chứ không hiện sai
  // ký tự, khớp đúng PO_WORD_FIXUPS bên dưới; thêm vào CHAR_FIXED_MAP không giải quyết được gì vì ký tự
  // không bao giờ tới được đây, vẫn phải tiếp tục vá theo CỤM TỪ như cũ nếu gặp từ MỚI chứa 'ư' bị rớt).
  '¡': 'Ă', '¢': 'Â', '£': 'Ê', '¤': 'Ô', '¥': 'Ơ', '¯': 'Ằ',
  'º': 'Ẳ', '¼': 'ẳ', '½': 'ẵ', '¿': 'Ẵ', 'À': 'Ắ', 'Á': 'Ầ',
  'Â': 'Ẩ', 'Ã': 'Ẫ', 'Ä': 'Ấ', 'Å': 'Ề', 'É': 'ẫ', 'Í': 'Ể',
  'Ð': 'é', 'Ù': 'Ễ', 'Ú': 'Ế', 'Û': 'Ồ', 'Ü': 'ĩ', 'à': 'Ổ',
  'â': 'õ', 'ä': 'ọ', 'ç': 'ỗ', 'ì': 'ỡ', 'î': 'ợ', 'ð': 'Ỗ',
  'û': 'ỷ', 'ü': 'ỹ', 'þ': 'ỵ', 'ÿ': 'Ố',
};
// PO_CHAR_CASE_MAP: ký tự thô mà bản PDF mẫu chỉ thấy xuất hiện ở 1 dạng hoa/thường (không đủ dữ liệu
// để tách 2 mã riêng như PO_CHAR_FIXED_MAP) — giá trị dưới đây là dạng THƯỜNG, viết hoa theo ngữ cảnh
// (xem poIsAsciiUpperToken()) khi từ chứa >=2 chữ cái ASCII và toàn bộ đều viết hoa (VD "ĐỐC" trong
// "TỔNG GIÁM ĐỐC" — không ảnh hưởng field nào ta thực sự đọc, khối chữ ký/con dấu không cần parse).
const PO_CHAR_CASE_MAP = {
  '¶': 'ả', '¸': 'á', '¹': 'ạ', 'Æ': 'ặ', 'Õ': 'ế', 'ã': 'ó', 'æ': 'ổ',
  'è': 'ố', 'ë': 'ở', 'μ': 'à', 'ê': 'ờ', 'ý': 'ý',
};
// PO_WORD_FIXUPS: 1 số từ bị MẤT hẳn ký tự 'ư' (không phải sai bảng mã mà đúng là rớt ký tự — font horn
// diacritic "ư" trong PDF này có bề rộng 0, PDF.js đôi khi không trả ra) — chỉ xảy ra ở đúng các từ liệt
// kê dưới đây trong mẫu phiếu (nhãn cố định "Người đặt/Số lượng/Phường..." VÀ có thể trùng tên riêng
// "Hương"/"tương" ở dữ liệu biến — literal fix theo đúng chuỗi thô, xác định 100% vì cùng 1 phông/mẫu).
const PO_WORD_FIXUPS = {
  'lîng': 'lượng', 'H¬ng': 'Hương', 'Ngêi': 'Người', 'Phêng': 'Phường',
  'Trng,': 'Trưng,', 't¬ng': 'tương', 'tríc': 'trước', 'díi': 'dưới',
  // 5 từ thêm (10/2026, mẫu "HD mua chung") — CÙNG lỗi "mất hẳn ký tự 'ư'" đã ghi chú ở trên, thêm đúng
  // các từ mới gặp (giữ nguyên 8 từ cũ, không đổi).
  'D¬ng': 'Dương', 'L¬ng': 'Lương', 'h¬ng': 'hương', 'níng': 'nướng', '§êng': 'Đường',
  // 1 từ thêm (11/2026, mẫu "Đơn giao qua Hàng Trống (HO)") — CÙNG lỗi "mất hẳn ký tự 'ư'", riêng từ
  // "Nước" trong tên sản phẩm (VD "Pororo_Nước vị dâu...") ghép liền sau dấu "_" nên PHẢI so khớp dạng
  // CHUỖI CON (xem poFixToken() sửa lại bên dưới — trước đây chỉ so khớp ĐÚNG TOÀN BỘ token, bỏ sót mọi
  // trường hợp từ nằm GIỮA 1 token dài hơn như "Pororo_Níc").
  'Níc': 'Nước',
};
function poIsAsciiUpperToken(tok) {
  const letters = Array.from(tok).filter(c => /[A-Za-z]/.test(c));
  return letters.length >= 2 && letters.every(c => c === c.toUpperCase());
}
// LỖI ĐÃ VÁ (11/2026, cùng đợt thêm 'Níc':'Nước' ở trên): PO_WORD_FIXUPS trước đây CHỈ khớp khi token
// (tách theo khoảng trắng) bằng CHÍNH XÁC 1 trong các chuỗi của bảng — bỏ sót khi từ bị lỗi nằm GIỮA 1
// token dài hơn (VD "Pororo_Níc" ghép liền bằng dấu "_", hoặc "lîng," dính dấu phẩy cuối câu). Đổi sang
// so khớp CHUỖI CON (tìm-và-thay mọi vị trí xuất hiện trong token) — vẫn đúng 100% cho các trường hợp
// khớp TOÀN BỘ token như trước (chuỗi con = cả chuỗi), không đổi hành vi cũ, chỉ mở rộng thêm.
function poFixToken(tok) {
  let result = tok;
  for (const raw in PO_WORD_FIXUPS) {
    if (result.includes(raw)) result = result.split(raw).join(PO_WORD_FIXUPS[raw]);
  }
  const upper = poIsAsciiUpperToken(result);
  return Array.from(result).map(ch => {
    if (PO_CHAR_FIXED_MAP[ch] !== undefined) return PO_CHAR_FIXED_MAP[ch];
    if (PO_CHAR_CASE_MAP[ch] !== undefined) { const v = PO_CHAR_CASE_MAP[ch]; return upper ? v.toUpperCase() : v; }
    return ch;
  }).join('');
}
// Sửa mojibake cho CẢ CHUỖI (có thể nhiều từ cách nhau bởi khoảng trắng, VD tên sản phẩm) — tách theo
// khoảng trắng, sửa từng từ rồi ghép lại (ranh giới từ không ảnh hưởng gì tới việc sửa ký tự).
function poFixText(text) {
  return String(text || '').split(/\s+/).filter(Boolean).map(poFixToken).join(' ');
}

// Nhóm các text item của 1 trang PDF thành từng DÒNG theo toạ độ Y (dung sai poLineTol) rồi sắp theo X
// trong dòng — phục hồi đúng thứ tự đọc thị giác (label/value đứng cạnh nhau), khác thứ tự content-stream
// thô của PDF (labels/values có thể bị in xen kẽ lộn xộn nếu đọc thẳng theo thứ tự vẽ).
const POP_LINE_TOL = 3.2;
async function poExtractLines(pdfDoc) {
  const lines = [];
  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const content = await page.getTextContent();
    const items = content.items
      .map(it => ({ str: poFixText(it.str), x: it.transform[4], y: it.transform[5] }))
      .filter(it => it.str.trim().length > 0);
    const pageLines = [];
    for (const it of items) {
      let line = pageLines.find(l => Math.abs(l.y - it.y) <= POP_LINE_TOL);
      if (!line) { line = { y: it.y, items: [] }; pageLines.push(line); }
      line.items.push(it);
    }
    pageLines.sort((a, b) => b.y - a.y);
    pageLines.forEach(l => l.items.sort((a, b) => a.x - b.x));
    pageLines.forEach(l => lines.push(l.items.map(it => it.str.trim())));
  }
  return lines;
}

// Tìm dòng có chứa token đúng bằng `label`, trả về tokens[idx+1+offset] (offset=1 mặc định: giá trị
// đứng NGAY SAU nhãn). `fromEnd`=true tìm từ dòng CUỐI lên (dùng cho "Địa chỉ:" xuất hiện 2 lần trong
// mẫu — lần 2 mới là địa chỉ nơi nhận/giao hàng ta cần, lần 1 là địa chỉ letterhead công ty phát hành).
function poFindValueAfterLabel(lines, label, offset, fromEnd) {
  const list = fromEnd ? lines.slice().reverse() : lines;
  for (const tokens of list) {
    const idx = tokens.indexOf(label);
    if (idx !== -1 && tokens[idx + (offset || 1)] !== undefined) return tokens[idx + (offset || 1)];
  }
  return '';
}
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng kèm ảnh chụp "Phiếu Phê Duyệt Đặt Hàng NCC" từ DSmart — "Người
// đặt: Nguyễn Thị Huyền" trong khi tên đầy đủ là "Nguyễn Thị Huyền Nhung", mất đúng từ cuối, lặp lại ở
// 2 phiếu độc lập khác mã): poFindValueAfterLabel() chỉ lấy ĐÚNG 1 token ngay sau nhãn — đúng với PHẦN
// LỚN trường hợp vì PDF.js thường gộp cả cụm tên vào 1 "text run"/1 token (xem fixture
// operation-order-po-sample-2.pdf: "Nguyễn Thị Hương" ra ĐÚNG 1 token). Nhưng 1 số phiếu (tuỳ font/engine
// xuất PDF của NCC/DSmart) tách tên thành NHIỀU text run liền kề trên CÙNG 1 dòng (VD "Nguyễn Thị Huyền" +
// "Nhung" thành 2 token riêng biệt) — poFindValueAfterLabel() chỉ đọc token đầu, cắt mất từ cuối. Hàm này
// GHÉP TẤT CẢ token liên tiếp sau nhãn cho tới khi gặp 1 token khác trông như NHÃN TRƯỜNG kế tiếp (kết
// thúc bằng ':', cùng quy ước mọi nhãn trong mẫu phiếu này — "Tại trạm:"/"NCC:"/"Ngày đặt:"...) hoặc hết
// dòng — an toàn không nuốt nhầm giá trị của field liền sau nếu lỡ chung 1 dòng, đồng thời khi chỉ có
// ĐÚNG 1 token (trường hợp đa số hiện tại) thì trả về giống hệt poFindValueAfterLabel(), không đổi hành
// vi cũ. Chỉ áp dụng cho field CÓ THỂ là cụm nhiều từ (hiện dùng cho ordererName) — các field khác
// (mã/số/ngày...) luôn đúng 1 token, không cần đổi.
function poFindMultiTokenValueAfterLabel(lines, label, offset) {
  const start = offset || 1;
  for (const tokens of lines) {
    const idx = tokens.indexOf(label);
    if (idx === -1) continue;
    const parts = [];
    for (let i = idx + start; i < tokens.length; i++) {
      const tok = tokens[i];
      if (/:$/.test(tok)) break; // gặp nhãn khác -> dừng, không gộp sang field kế tiếp
      parts.push(tok);
    }
    if (parts.length) return parts.join(' ');
  }
  return '';
}
// LỖI ĐÃ VÁ (10/2026, mẫu "HD mua chung" — không lấy được Mã NCC): mẫu 1 ("NCC:") và mẫu 2 ("Nhà cung
// cấp:") CÙNG cấu trúc dòng/offset giá trị, chỉ khác đúng chữ nhãn. poFindValueAfterLabel() so khớp
// CHÍNH XÁC từng ký tự nên không bắt được nhãn khác. Thử LẦN LƯỢT từng nhãn biết trước, nhãn nào khớp
// trước dùng ngay — 'NCC:' luôn thử TRƯỚC nên hành vi mẫu 1 giữ nguyên 100% (khớp ngay ở lần thử đầu).
function poFindValueAfterAnyLabel(lines, labels, offset, fromEnd) {
  for (const label of labels) {
    const v = poFindValueAfterLabel(lines, label, offset, fromEnd);
    if (v) return v;
  }
  return '';
}
function poFindLineWithLabel(lines, label) {
  return lines.find(tokens => tokens.includes(label)) || null;
}
// LỖI ĐÃ VÁ (10/2026 — phản hồi người dùng: số lượng/thành tiền sai khi import tới hàng chục nghìn/
// trăm triệu): poParseMoney() cũ dùng regex giữ nguyên dấu chấm (coi là thập phân) — "100.000.000" có
// TỚI 2 dấu chấm nên Number() ra NaN -> về 0, "10.000" bị đọc nhầm thành 10 (sai 1000 lần). Đối chiếu 2
// mẫu PDF thật (mẫu "HD mua chung" dùng dấu PHẨY làm phân cách nghìn — "1,659,588" — mẫu cũ chưa rõ quy
// ước) cho thấy KHÔNG thể giả định cố định 1 kiểu dấu cho mọi NCC — hàm dưới đây tự nhận diện: dấu phân
// cách CUỐI CÙNG trong chuỗi là THẬP PHÂN chỉ khi có ĐÚNG 1-2 chữ số theo sau (quy ước tiền tệ thông
// thường, VD "12.00"/"2,5"); còn lại (luôn đúng 3 chữ số theo sau, VD "...000") là phân cách NGHÌN, bỏ
// hẳn. Quy tắc này đúng cho CẢ 2 kiểu dấu (chấm/phẩy làm nghìn hay thập phân) mà không cần đoán trước.
function poParseVNNumber(str) {
  let s = String(str || '').trim().replace(/[^\d.,-]/g, '');
  if (!s) return 0;
  const lastSep = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (lastSep === -1) { const n = Number(s); return Number.isFinite(n) ? n : 0; }
  const intPart = s.slice(0, lastSep).replace(/[.,]/g, '');
  const fracPart = s.slice(lastSep + 1).replace(/[.,]/g, '');
  const isDecimal = fracPart.length > 0 && fracPart.length <= 2;
  const n = Number(isDecimal ? `${intPart}.${fracPart}` : `${intPart}${fracPart}`);
  return Number.isFinite(n) ? n : 0;
}
// "27/08/2026" -> "2026-08-27" (input type="date"). Trả '' nếu không đúng định dạng dd/mm/yyyy.
function poDdMmYyyyToIso(str) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(str || '').trim());
  if (!m) return '';
  const [, d, mo, y] = m;
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}
// "27/08/2026" + "09:22" -> "2026-08-27T09:22" (input type="datetime-local").
function poDdMmYyyyHmToIso(dateStr, timeStr) {
  const iso = poDdMmYyyyToIso(dateStr);
  if (!iso) return '';
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(timeStr || '').trim());
  return m ? `${iso}T${m[1].padStart(2, '0')}:${m[2]}` : iso + 'T00:00';
}

// Parse toàn bộ field cần điền từ mảng dòng (poExtractLines()) — hardcode theo cấu trúc chung của các
// mẫu phiếu đặt hàng NCC đã xác nhận (mẫu 1 "120HT_PO.pdf" + mẫu 2 "HD mua chung", 10/2026 — 2 mẫu khác
// nhau đúng ở nhãn Nhà Cung Cấp, CÙNG mọi cấu trúc dòng/offset khác), KHÔNG cố đoán/tổng quát cho bố cục
// khác hẳn ngoài 2 mẫu đã xác nhận.
function parsePoLinesToFields(lines) {
  const f = {};
  f.poNumber = poFindValueAfterLabel(lines, 'Số Đơn:');
  const orderDateStr = poFindValueAfterLabel(lines, 'Ngày đặt:');
  const orderTimeLine = poFindLineWithLabel(lines, 'Ngày đặt:');
  const orderTimeStr = orderTimeLine ? orderTimeLine[orderTimeLine.indexOf('Ngày đặt:') + 2] : '';
  f.orderDate = poDdMmYyyyHmToIso(orderDateStr, orderTimeStr);
  f.deliveryDate = poDdMmYyyyToIso(poFindValueAfterLabel(lines, 'Ngày giao:'));
  f.ordererName = poFindMultiTokenValueAfterLabel(lines, 'Người đặt:');
  f.stationCode = poFindValueAfterLabel(lines, 'Tại trạm:');
  // LỖI ĐÃ VÁ (10/2026, file "HD mua chung"): mẫu 2 ghi đầy đủ "Nhà cung cấp:" thay vì viết tắt "NCC:"
  // — thử CẢ 2 nhãn, 'NCC:' luôn thử trước nên mẫu 1 không đổi hành vi.
  f.supplierCode = poFindValueAfterAnyLabel(lines, ['NCC:', 'Nhà cung cấp:'], 1);
  f.supplierName = poFindValueAfterAnyLabel(lines, ['NCC:', 'Nhà cung cấp:'], 2);
  f.supplierTaxCode = poFindValueAfterLabel(lines, 'MST:');
  f.receivingLocationCode = poFindValueAfterLabel(lines, 'Nơi nhận:', 1);
  f.receivingLocationName = poFindValueAfterLabel(lines, 'Nơi nhận:', 2);
  f.deliveryAddress = poFindValueAfterLabel(lines, 'Địa chỉ:', 1, true);
  f.discountAmount = poParseVNNumber(poFindValueAfterLabel(lines, 'Giá trị chiết khấu'));
  f.afterDiscountAmount = poParseVNNumber(poFindValueAfterLabel(lines, 'Thành tiền sau CK:'));
  f.vatAmount = poParseVNNumber(poFindValueAfterLabel(lines, 'VAT'));
  f.paymentTotalAmount = poParseVNNumber(poFindValueAfterLabel(lines, 'Tổng giá trị thanh toán'));

  // Bảng hạng mục: mỗi dòng hàng thật có đúng 8 token [STT, Tên hàng, Mã hàng, Mã vạch, ĐVT, SL, Đơn
  // giá, Thành tiền] — nhận diện bằng STT/Mã hàng/Mã vạch đều thuần số, ĐVT ngắn (khác hẳn dòng tiêu đề
  // bảng/dòng tổng cộng có số token hoặc kiểu dữ liệu khác).
  f.items = [];
  for (const tokens of lines) {
    if (tokens.length !== 8) continue;
    const [stt, name, productCode, barcode, unit, qty, unitPrice, amount] = tokens;
    if (!/^\d+$/.test(stt) || !/^\d+$/.test(productCode) || !/^\d+$/.test(barcode)) continue;
    if (!unit || unit.length > 4) continue;
    f.items.push({
      name, productCode, barcode, unit,
      qty: poParseVNNumber(qty),
      unitPrice: poParseVNNumber(unitPrice),
      note: ''
    });
  }
  return f;
}

// Điền field đơn (input/textarea theo id) nếu tìm thấy phần tử và giá trị không rỗng — KHÔNG ghi đè nếu
// parser không đọc được (để trống, người dùng tự nhập tay), không throw nếu thiếu phần tử.
function poFillField(id, value) {
  const el = document.getElementById(id);
  if (el && value) el.value = value;
}
function poFillMoneyField(id, value) {
  const el = document.getElementById(id);
  if (el && value) el.value = formatMoneyDisplay(value);
}

// Handler onchange của #voFile (data-op-change) — chỉ tự động đọc khi tệp chọn là PDF; các định dạng
// khác (ảnh báo giá/hợp đồng scan...) giữ nguyên hành vi CŨ (chỉ đính kèm, không tự đọc) vì đây là
// hành vi MỚI HOÀN TOÀN, không có gì để tự đọc từ ảnh/docx.
async function handleOperationOrderPdfUpload(event) {
  // Đợt "Nhập hàng loạt nhiều file" — CHỌN NHIỀU file (voFile giờ có thuộc tính multiple) rẽ nhánh sang
  // tạo hàng loạt (mỗi file tự parse + tự tạo NGAY 1 đơn, không rà soát tay). Chọn ĐÚNG 1 file: rơi
  // xuống toàn bộ phần thân hàm này giữ NGUYÊN 100% hành vi cũ (tự điền form, chờ người dùng tự bấm "Gửi
  // phê duyệt") — không đổi 1 dòng nào phía dưới cho trường hợp 1 file.
  if (event.target.files && event.target.files.length > 1) {
    return handleOperationOrderMultiFilePdfUpload(event);
  }
  // Chip "📎 tên file [✕]" dùng chung (xem onSingleFileChosen()/core.js) — voFile ĐÃ có data-op-change
  // riêng cho nghiệp vụ đọc PDF nên gọi thẳng hàm chip ở đây thay vì gắn thêm data-op-change="onSingleFileChosen"
  // song song trên HTML (1 input chỉ nhận 1 data-op-change) — cùng khuôn onItPriceFileChange() (module-itsupport-price.js).
  onSingleFileChosen(event.target, 'voFileChip');
  const file = event.target.files && event.target.files[0];
  const statusEl = document.getElementById('voPdfParseStatus');
  if (!statusEl) return;
  if (!file || file.type !== 'application/pdf') { statusEl.classList.add('hidden'); return; }

  statusEl.className = 'text-xs mt-1 p-2 rounded border bg-gray-50 text-gray-600 border-gray-200';
  statusEl.innerText = '⏳ Đang đọc thông tin từ file PDF để tự điền form...';
  statusEl.classList.remove('hidden');

  // Audit nghiệp vụ (đợt 4): chọn PDF MỚI trong khi dữ liệu PDF TRƯỚC còn đang khoá (operationOrderPoLocked)
  // — xoá sạch giá trị + mở khoá TRƯỚC khi điền dữ liệu MỚI. Trước đây poFillField()/poFillMoneyField()
  // chỉ ghi đè khi phiếu MỚI có giá trị (khác rỗng), nên field nào phiếu MỚI KHÔNG đọc được (VD thiếu
  // "Ngày Giao") vẫn giữ nguyên giá trị của phiếu CŨ nhưng lại chuyển sang MỞ KHOÁ (applyOperationOrderPoLock()
  // tự mở khoá field không có trong parsedFields mới) — dễ lẫn dữ liệu giữa 2 nhà cung cấp khác nhau nếu
  // người dùng chọn thẳng file khác thay vì bấm "🔄 Nhập Lại Từ Đầu" trước (thao tác tự nhiên hơn). Không
  // đụng operationOrderPoLocked=false (lần đầu chọn PDF, chưa có gì để xoá) hay các field KHÔNG do PDF
  // khoá (Tiêu Đề/Nhà Cung Cấp/Ghi Chú — người dùng có thể đã tự gõ, không nên mất).
  if (operationOrderPoLocked) {
    Object.keys(OPERATION_ORDER_PO_FIELD_TO_KEY).forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    operationOrderItems = [];
    applyOperationOrderPoLock(null);
  }

  try {
    // pdfjsLib giờ nạp LƯỜI qua ensurePdfJsReady() (core.js, Task hiệu năng) — trước đây nạp sẵn tĩnh lúc
    // mở trang nên chỉ cần chờ; giờ gọi thẳng, tự tải lần đầu cần dùng (có cache, gọi nhiều lần không
    // tải lại) — xem chú thích ở core.js.
    await ensurePdfJsReady();

    const buf = await file.arrayBuffer();
    const pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    const lines = await poExtractLines(pdfDoc);
    const f = parsePoLinesToFields(lines);

    const gotAnything = f.poNumber || f.ordererName || f.supplierCode || f.items.length > 0;
    if (!gotAnything) throw new Error('Không đọc được thông tin từ file, vui lòng nhập tay');

    if (f.supplierName && !document.getElementById('voSupplier').value.trim()) {
      document.getElementById('voSupplier').value = f.supplierName;
    }
    if (!document.getElementById('voTitle').value.trim() && f.supplierName) {
      document.getElementById('voTitle').value = `Đặt hàng NCC ${f.supplierName}${f.poNumber ? ' - ' + f.poNumber : ''}`;
    }
    poFillField('voPoNumber', f.poNumber);
    poFillField('voOrderDate', f.orderDate);
    poFillField('voDeliveryDate', f.deliveryDate);
    poFillField('voOrdererName', f.ordererName);
    poFillField('voStationCode', f.stationCode);
    poFillField('voSupplierCode', f.supplierCode);
    poFillField('voSupplierTaxCode', f.supplierTaxCode);
    poFillField('voReceivingLocationCode', f.receivingLocationCode);
    poFillField('voReceivingLocationName', f.receivingLocationName);
    poFillField('voDeliveryAddress', f.deliveryAddress);
    poFillMoneyField('voDiscountAmount', f.discountAmount);
    poFillMoneyField('voVatAmount', f.vatAmount);
    poFillMoneyField('voAfterDiscountAmount', f.afterDiscountAmount);
    poFillMoneyField('voPaymentTotalAmount', f.paymentTotalAmount);

    if (f.items.length > 0) {
      operationOrderItems = f.items;
    }
    // Khoá ĐÚNG các field vừa tự điền được giá trị (yêu cầu mới) — tránh gõ đè nhầm số liệu đã đọc đúng
    // từ phiếu NCC. Gọi SAU CÙNG (applyOperationOrderPoLock() tự render lại bảng hạng mục) vì cần
    // operationOrderItems đã gán xong ở trên.
    applyOperationOrderPoLock(f);

    statusEl.className = 'text-xs mt-1 p-2 rounded border bg-emerald-50 text-emerald-800 border-emerald-200';
    statusEl.innerText = `✅ Đã tự điền form từ file PDF (${f.items.length} hạng mục) — các field vừa điền đã được khoá lại, bấm "🔄 Nhập Lại Từ Đầu" nếu cần chọn file khác/gõ tay. Vui lòng kiểm tra lại trước khi gửi phê duyệt.`;
  } catch (err) {
    statusEl.className = 'text-xs mt-1 p-2 rounded border bg-amber-50 text-amber-800 border-amber-200';
    statusEl.innerText = `⚠️ Không đọc được thông tin từ file, vui lòng nhập tay. (${err.message})`;
  }
}

// Đợt "Nhập hàng loạt nhiều file" — nhánh CHỌN NHIỀU file của voFile (xem điều kiện rẽ nhánh ở đầu
// handleOperationOrderPdfUpload()). KHÁC hẳn nhánh 1 file: KHÔNG điền form/chờ người dùng tự bấm gửi —
// mỗi file tự parse rồi TỰ TẠO NGAY 1 đơn hàng riêng qua callCreateAction() (y hệt submitOperationOrder(),
// chỉ khác nguồn dữ liệu là parser thay vì đọc DOM form). Chạy TUẦN TỰ (for...of + await, KHÔNG
// Promise.all) — cố ý: nhờ vậy đơn của file trước đã kịp ghi vào collection server TRƯỚC KHI file sau
// được validate, nên đúng luật chặn trùng Số Đơn NCC sẵn có ở lib/createValidation.js
// (operationOrders.extraValidate) tự phát hiện được CẢ trùng NGAY TRONG CÙNG 1 đợt chọn nhiều file, không
// cần tự dò trùng ở client. Số đơn NCC trùng (hoặc file lỗi/không đọc được) chỉ SKIP đúng 1 file đó, KHÔNG
// chặn các file còn lại trong đợt — đúng yêu cầu nghiệp vụ.
async function handleOperationOrderMultiFilePdfUpload(event) {
  const files = Array.from(event.target.files || []);
  const statusEl = document.getElementById('voPdfParseStatus');
  const chipEl = document.getElementById('voFileChip');
  if (chipEl) chipEl.innerHTML = `<span class="inline-flex items-center gap-1 bg-gray-100 border rounded px-2 py-0.5 text-[11px]">📎 Đã chọn ${files.length} file — sẽ tự tạo hàng loạt</span>`;

  const orderLocationType = activeOperationOrderSubTab;
  // "Nhóm Phê Duyệt Cuối" (10/2026) — nhánh nhập hàng loạt KHÔNG có form riêng cho từng đơn để người
  // dùng tự chọn Cấp/Nhóm — dùng ĐÚNG 1 lựa chọn đang chọn sẵn ở form 1-file (cùng mount, cùng sub-tab)
  // áp dụng CHUNG cho mọi đơn parse ra trong đợt này (nếu quy trình STORE/HO này chưa cấu hình đủ,
  // approvalLevel vẫn là null và không đụng gì tới payload, y hệt nhánh 1 file).
  const extraApproval = readSelectedExtraApprovalLayers(`OPERATION_ORDER_${orderLocationType}`);
  if (orderLocationType !== 'STORE' && orderLocationType !== 'HO') {
    return alert('⛔ Vui lòng chọn đúng sub-tab "Đặt Hàng Tại Siêu Thị"/"Đặt Hàng Tại HO" trước khi tạo đơn!');
  }
  if (!canCreateOperationOrderClient(currentUser)) return alert('⛔ Bạn không có quyền tạo đơn hàng!');

  await ensurePdfJsReady();

  const created = [];
  const skipped = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (statusEl) {
      statusEl.className = 'text-xs mt-1 p-2 rounded border bg-gray-50 text-gray-600 border-gray-200';
      statusEl.innerText = `⏳ Đang xử lý file ${i + 1}/${files.length}: ${file.name}...`;
      statusEl.classList.remove('hidden');
    }
    try {
      if (file.type !== 'application/pdf') throw new Error('Không phải file PDF');
      const buf = await file.arrayBuffer();
      const pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
      const lines = await poExtractLines(pdfDoc);
      const f = parsePoLinesToFields(lines);
      const gotAnything = f.poNumber || f.ordererName || f.supplierCode || f.items.length > 0;
      if (!gotAnything) throw new Error('Không đọc được thông tin từ file');
      const validItems = (f.items || []).filter(it => it.name && it.qty > 0);
      if (!validItems.length) throw new Error('Không có hạng mục hợp lệ (Tên hàng + Số lượng > 0)');

      const uploaded = await uploadFileToServer(file, 'operationOrder');
      const title = `Đặt hàng NCC ${f.supplierName || ''}${f.poNumber ? ' - ' + f.poNumber : ''}`.trim() || `Đặt hàng NCC (${file.name})`;
      const payload = {
        code: generateOperationOrderCode(), title, supplier: f.supplierName || '', note: '', items: validItems,
        fileUrl: uploaded.fileUrl, fileName: uploaded.fileName, fileType: uploaded.fileType, orderLocationType,
        poNumber: f.poNumber || '', orderDate: f.orderDate || '', deliveryDate: f.deliveryDate || '',
        ordererName: f.ordererName || '', stationCode: f.stationCode || '', supplierCode: f.supplierCode || '',
        supplierTaxCode: f.supplierTaxCode || '', receivingLocationCode: f.receivingLocationCode || '',
        receivingLocationName: f.receivingLocationName || '', deliveryAddress: f.deliveryAddress || '',
        discountAmount: f.discountAmount || 0, vatAmount: f.vatAmount || 0,
        afterDiscountAmount: f.afterDiscountAmount || 0, paymentTotalAmount: f.paymentTotalAmount || 0
      };
      if (extraApproval.approvalLevel !== null) {
        payload.approvalLevel = extraApproval.approvalLevel;
        payload.selectedExtraApprovalLayerKeys = extraApproval.selectedLayerKeys;
        payload.selectedExtraApprovalLayerMembers = extraApproval.selectedLayerMembers;
      }
      const result = await callCreateAction('operationOrders', payload);
      DB.operationOrders.unshift(result.item);
      logSystemAction(OPERATION_KIND_META.operationOrders.logModule, 'CREATE', `Tạo đơn hàng [${result.item.code} - ${title}] (${OPERATION_ORDER_SUBTAB_LABELS[orderLocationType]}) — nhập hàng loạt`, 'SUCCESS', result.item.code);
      notifyOperationApprovalNeeded('operationOrders', result.item);
      created.push({ fileName: file.name, code: result.item.code, poNumber: payload.poNumber, warning: result.warning });
    } catch (err) {
      skipped.push({ fileName: file.name, reason: err.message });
    }
  }

  if (statusEl) statusEl.classList.add('hidden');
  resetOperationOrderForm();
  closeOperationOrderForm(); // về Danh Sách để thấy hồ sơ vừa lưu
  renderOperationOrderList();

  const lines2 = [`✅ Đã tạo ${created.length}/${files.length} đơn hàng.`];
  if (created.length) lines2.push(...created.map(c => `  • ${c.fileName} → ${c.code}${c.poNumber ? ' (Số Đơn NCC: ' + c.poNumber + ')' : ''}`));
  if (skipped.length) {
    lines2.push(`⏭️ Bỏ qua ${skipped.length} file:`);
    lines2.push(...skipped.map(s => `  • ${s.fileName}: ${s.reason}`));
  }
  // warning (LỖI ĐÃ VÁ, đợt rà soát chuyên sâu 10/2026) — cùng lý do submitOperationOrder(): cảnh báo
  // ngay nếu 1 đơn tạo hàng loạt lọc approver theo siêu thị ra danh sách RỖNG, tránh treo âm thầm.
  const warned = created.filter(c => c.warning);
  if (warned.length) {
    lines2.push(`⚠️ ${warned.length} đơn CHƯA có người duyệt khớp đúng siêu thị (chỉ Admin duyệt được cho tới khi cấu hình lại):`);
    lines2.push(...warned.map(c => `  • ${c.code}`));
  }
  alert(lines2.join('\n'));
}

async function submitOperationOrder(e) {
  e.preventDefault();
  if (!canCreateOperationOrderClient(currentUser)) return alert('⛔ Bạn không có quyền tạo đơn hàng!');
  // orderLocationType: KHÔNG có ô chọn tay — gắn ngầm theo đúng sub-tab "Đặt Hàng Tại Siêu Thị"/"Đặt
  // Hàng Tại HO" đang mở lúc bấm gửi (mirror priceType của itPriceApprovals, xem
  // submitItPriceApproval()). Form chỉ hiện được khi activeOperationOrderSubTab là 'STORE'/'HO'
  // (setOperationOrderSubTab() ẩn hẳn #opOrderListPanel ở tab 'REPORT') nên về lý thuyết luôn hợp lệ ở
  // đây — vẫn kiểm lại tường minh để không gửi 'REPORT' lên server nếu có lỗi UI/race hiếm gặp nào.
  if (activeOperationOrderSubTab !== 'STORE' && activeOperationOrderSubTab !== 'HO') {
    return alert('⛔ Vui lòng chọn đúng sub-tab "Đặt Hàng Tại Siêu Thị"/"Đặt Hàng Tại HO" trước khi tạo đơn!');
  }
  const orderLocationType = activeOperationOrderSubTab;
  const code = document.getElementById('voCode').value.trim();
  const title = document.getElementById('voTitle').value.trim();
  const supplier = document.getElementById('voSupplier').value.trim();
  const note = document.getElementById('voNote').value.trim();
  const validItems = operationOrderItems.filter(it => it.name.trim() && it.qty > 0);
  if (validItems.length === 0) return alert('Vui lòng nhập ít nhất 1 hạng mục hợp lệ (có Tên hàng và Số lượng > 0)!');

  let fileUrl = '', fileName = '', fileType = '';
  const fileInput = document.getElementById('voFile');
  if (fileInput.files && fileInput.files[0]) {
    try {
      const uploaded = await uploadFileToServer(fileInput.files[0], 'operationOrder');
      fileUrl = uploaded.fileUrl; fileName = uploaded.fileName; fileType = uploaded.fileType;
    } catch (err) { return alert(`⛔ ${err.message}`); }
  }

  // Các field MỚI đọc từ phiếu đặt hàng NCC (đợt "Đọc PDF Đơn Hàng tự động điền form") — người dùng có
  // thể để trống hoàn toàn (không upload PDF) hoặc tự sửa lại sau khi PDF tự điền, server coi TẤT CẢ là
  // optional (xem lib/createValidation.js operationOrders.extraValidate).
  const poNumber = document.getElementById('voPoNumber').value.trim();
  const orderDate = document.getElementById('voOrderDate').value;
  const deliveryDate = document.getElementById('voDeliveryDate').value;
  const ordererName = document.getElementById('voOrdererName').value.trim();
  const stationCode = document.getElementById('voStationCode').value.trim();
  const supplierCode = document.getElementById('voSupplierCode').value.trim();
  const supplierTaxCode = document.getElementById('voSupplierTaxCode').value.trim();
  const receivingLocationCode = document.getElementById('voReceivingLocationCode').value.trim();
  const receivingLocationName = document.getElementById('voReceivingLocationName').value.trim();
  const deliveryAddress = document.getElementById('voDeliveryAddress').value.trim();
  const discountAmount = getMoneyValue(document.getElementById('voDiscountAmount'));
  const vatAmount = getMoneyValue(document.getElementById('voVatAmount'));
  const afterDiscountAmount = getMoneyValue(document.getElementById('voAfterDiscountAmount'));
  const paymentTotalAmount = getMoneyValue(document.getElementById('voPaymentTotalAmount'));

  let customData;
  try {
    customData = await collectDynamicFieldsData('OPERATION_ORDER');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const payload = {
    code, title, supplier, note, items: validItems, fileUrl, fileName, fileType, orderLocationType,
    poNumber, orderDate, deliveryDate, ordererName, stationCode, supplierCode, supplierTaxCode,
    receivingLocationCode, receivingLocationName, deliveryAddress,
    discountAmount, vatAmount, afterDiscountAmount, paymentTotalAmount,
    customData
  };
  // "Nhóm Phê Duyệt Cuối" (10/2026) — moduleKey khớp đúng sub-tab đang mở (STORE -> OPERATION_ORDER_STORE,
  // HO -> OPERATION_ORDER_HO, mỗi bên 1 bộ nhóm/cấp độc lập).
  const extraApprovalModuleKey = `OPERATION_ORDER_${orderLocationType}`;
  const extraApproval = readSelectedExtraApprovalLayers(extraApprovalModuleKey);
  if (extraApproval.approvalLevel !== null) {
    payload.approvalLevel = extraApproval.approvalLevel;
    payload.selectedExtraApprovalLayerKeys = extraApproval.selectedLayerKeys;
    payload.selectedExtraApprovalLayerMembers = extraApproval.selectedLayerMembers;
  }
  let newItem, warning;
  try {
    const result = await callCreateAction('operationOrders', payload);
    newItem = result.item;
    warning = result.warning;
  } catch (err) { return alert(`⛔ ${err.message}`); }

  DB.operationOrders.unshift(newItem);
  logSystemAction(OPERATION_KIND_META.operationOrders.logModule, 'CREATE', `Tạo đơn hàng [${newItem.code} - ${title}] (${OPERATION_ORDER_SUBTAB_LABELS[orderLocationType]})`, 'SUCCESS', newItem.code);
  notifyOperationApprovalNeeded('operationOrders', newItem);

  // warning (LỖI ĐÃ VÁ, đợt rà soát chuyên sâu 10/2026): server trả kèm cảnh báo nếu lọc approver theo
  // đúng siêu thị (resolveOperationOrderStoreMixedApprovers(), lib/workflowEngine.js — "Quy Trình Hỗn
  // Hợp") ra danh sách RỖNG — đơn vẫn tạo được nhưng chưa ai (ngoài admin) duyệt được, cần báo ngay để
  // người tạo/admin biết mà xử lý cấu hình Người Duyệt, không để đơn "treo" âm thầm.
  alert(warning ? `⚠️ ${warning}` : '✅ Đã gửi đơn hàng thành công!');
  resetOperationOrderForm();
  closeOperationOrderForm(); // về Danh Sách để thấy hồ sơ vừa lưu
  renderOperationOrderList();
}

// resetOperationOrderForm() — dọn form + trạng thái JS riêng: mã tự sinh mới, bảng hạng mục về đúng 1
// dòng trống (operationOrderItems[]), ẩn lại khối trạng thái đọc PDF, thu gọn về đúng trạng thái MỞ mặc
// định của "Chi Tiết Từ Phiếu Đặt Hàng" (đúng như lúc mới mở tab), xoá chip file voFile (form.reset()
// không tự bắn 'change' nên chip cũ phải xoá tường minh, xem clearSingleFileInput()/core.js).
function resetOperationOrderForm() {
  const formEl = document.getElementById('operationOrderForm');
  if (!formEl) return;
  formEl.reset();
  document.getElementById('voCode').value = generateOperationOrderCode();
  operationOrderItems = [];
  addOperationOrderItemRow();
  clearSingleFileInput('voFile', 'voFileChip');
  document.getElementById('voPdfParseStatus').classList.add('hidden');
  const poBox = document.getElementById('operationOrderPoDetailsBox');
  if (poBox) poBox.classList.remove('hidden');
  const poToggleBtn = document.querySelector('[data-op="toggleOperationOrderPoDetailsBox"]');
  if (poToggleBtn) poToggleBtn.innerText = poToggleBtn.innerText.replace(/^[▾▸]/, '▾');
  // Mở lại khoá đọc-từ-PDF (yêu cầu mới) — form.reset() ở trên KHÔNG tự gỡ thuộc tính readonly/class đã
  // gán qua JS, phải tự làm tường minh (cùng lý do chip file voFile phải xoá tường minh ở trên).
  applyOperationOrderPoLock(null);
  // LỖI ĐÃ VÁ (10/2026, phản hồi người dùng — "Cấp Phê Duyệt Cuối Cùng" đổi nhưng "Phê Duyệt Thêm" không
  // theo kịp): formEl.reset() ở trên đưa <select id="extraApprovalLevel_OPERATION_ORDER_STORE/HO"> về
  // lại option đầu tiên NHƯNG KHÔNG bắn sự kiện 'change', nên khối checkbox "Phê Duyệt Thêm" không tự vẽ
  // lại theo — gọi lại renderExtraApprovalMount() (đúng moduleKey khớp sub-tab ST/HO đang mở, mirror lời
  // gọi gốc ở setOperationOrderSubTab()) để đồng bộ lại cả 2 khối.
  renderExtraApprovalMount(`OPERATION_ORDER_${activeOperationOrderSubTab}`, 'extraApprovalMount_OPERATION_ORDER');
}

// Thu gọn form "Tạo Đơn Hàng Mới" (10/2026, yêu cầu người dùng "thu gọn form nhập") — openOperationOrderForm()
// LUÔN gọi lại resetOperationOrderForm() trước khi hiện form, đảm bảo bảng hạng mục về đúng 1 dòng trống +
// input file/khoá PDF được xoá sạch mỗi lần mở, không giữ dữ liệu/trạng thái của lần mở trước.
function openOperationOrderForm() {
  resetOperationOrderForm();
  document.getElementById('operationOrderForm').classList.remove('hidden');
}
function closeOperationOrderForm() {
  document.getElementById('operationOrderForm').classList.add('hidden');
}

async function submitOperationStoreOpening(e) {
  e.preventDefault();
  if (!canCreateOperationStoreOpeningClient(currentUser)) return alert('⛔ Bạn không có quyền tạo đề xuất mở mới siêu thị!');
  const code = document.getElementById('vsoCode').value.trim();
  const storeName = document.getElementById('vsoStoreName').value.trim();
  const address = document.getElementById('vsoAddress').value.trim();
  const area = Number(document.getElementById('vsoArea').value) || 0;
  // "Ngân Sách Phê Duyệt" (Danh Mục Đầu Tư) — field DUY NHẤT còn lại cho ngân sách hồ sơ (đợt gỡ bỏ hẳn
  // field cũ "Chi Phí Phê Duyệt"), xem chú thích đầy đủ ở lib/createValidation.js extraValidate
  // operationStoreOpenings.
  const approvedBudget = getMoneyValue(document.getElementById('vsoApprovedBudget'));
  const expectedOpenDate = document.getElementById('vsoOpenDate').value;
  // Người Phụ Trách: gửi USERNAME đã resolve qua picker sdd* (không phải text hiển thị) — server tự tra
  // lại tên hiển thị (personInChargeName) từ đúng tài khoản này, xem resolveOperationPersonInChargeUsername().
  const vsoPersonInChargeText = document.getElementById('vsoPersonInChargeInput').value.trim();
  const personInCharge = document.getElementById('vsoPersonInChargeUsername').value || '';
  if (vsoPersonInChargeText && !personInCharge) {
    return alert('Vui lòng chọn đúng người phụ trách từ danh sách gợi ý (gõ tên hoặc tài khoản để tìm)!');
  }
  const note = document.getElementById('vsoNote').value.trim();

  let fileUrl = '', fileName = '', fileType = '';
  const fileInput = document.getElementById('vsoFile');
  if (fileInput.files && fileInput.files[0]) {
    try {
      const uploaded = await uploadFileToServer(fileInput.files[0], 'operationStoreOpening');
      fileUrl = uploaded.fileUrl; fileName = uploaded.fileName; fileType = uploaded.fileType;
    } catch (err) { return alert(`⛔ ${err.message}`); }
  }

  let customData;
  try {
    customData = await collectDynamicFieldsData('OPERATION_STORE_OPEN');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const payload = { code, storeName, address, area, approvedBudget, expectedOpenDate, personInCharge, note, fileUrl, fileName, fileType, customData };
  let newItem;
  try {
    const result = await callCreateAction('operationStoreOpenings', payload);
    newItem = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }

  DB.operationStoreOpenings.unshift(newItem);
  logSystemAction(OPERATION_KIND_META.operationStoreOpenings.logModule, 'CREATE', `Tạo đề xuất mở mới siêu thị [${newItem.code} - ${storeName}]`, 'SUCCESS', newItem.code);
  // Mục H: module Vận Hành > Siêu Thị không còn qua bước phê duyệt của ai khác — hồ sơ đã tự
  // APPROVED ngay lúc tạo (xem lib/createValidation.js), không cần thông báo "cần bạn phê duyệt" nữa
  // (KHÔNG đụng notifyOperationApprovalNeeded('operationOrders', ...) — "Phê Duyệt Đơn Hàng" là luồng
  // riêng, vẫn giữ nguyên quy trình duyệt cũ).

  alert('✅ Đã lưu đề xuất mở mới siêu thị thành công!');
  resetOperationStoreOpenForm();
  closeOperationStoreOpenForm(); // về Danh Sách để thấy hồ sơ vừa lưu
  renderOperationList('operationStoreOpenings');
  // Mục G: tự động chuyển sang tab "Danh mục đầu tư" + mở modal ngay cho hồ sơ vừa tạo, để người lập
  // tiếp tục nhập chi phí luôn mà không phải tự tìm lại hồ sơ ở tab khác.
  setOperationStoreSubTab('ESTIMATE');
  openOperationEstimateModal('operationStoreOpenings', newItem.id);
}

// resetOperationStoreOpenForm() — form.reset() tự xoá input text/hidden (vsoPersonInChargeUsername) về
// '' đúng ý, chỉ cần bổ sung mã tự sinh mới + chip file vsoFile (xem lý do chung ở resetOperationOrderForm()).
function resetOperationStoreOpenForm() {
  const formEl = document.getElementById('operationStoreOpenForm');
  if (!formEl) return;
  formEl.reset();
  document.getElementById('vsoCode').value = generateOperationStoreOpenCode();
  clearSingleFileInput('vsoFile', 'vsoFileChip');
}

// Thu gọn form "Tạo Đề Xuất Mở Mới Siêu Thị" (10/2026) — cùng khuôn openOperationOrderForm() ở trên.
function openOperationStoreOpenForm() {
  resetOperationStoreOpenForm();
  document.getElementById('operationStoreOpenForm').classList.remove('hidden');
}
function closeOperationStoreOpenForm() {
  document.getElementById('operationStoreOpenForm').classList.add('hidden');
}

// A1 (11/2026, yêu cầu QA "upload được nhiều file đính kèm" lúc Tạo Đề Xuất Sửa Chữa) — mirror ĐÚNG
// pattern tải-ngay-khi-chọn đã có sẵn cho estimateItems[].attachments[] (onOperationEstimateAttachmentFileChange()
// ở trên): mỗi tệp chọn được tải lên NGAY (không đợi submit form), gộp vào mảng JS module-scope
// vrPendingAttachments, cap 10 tệp — lỗi 1 tệp không chặn các tệp còn lại. GIỮ NGUYÊN field fileUrl/
// fileName/fileType cũ (gán = tệp ĐẦU TIÊN trong danh sách) để mọi chỗ đọc cũ (buildOperationDetailsHTML/
// viewOperationAttachment mặc định, tìm kiếm từ khoá...) vẫn hoạt động đúng không cần sửa thêm.
let vrPendingAttachments = [];
let vrAttachmentUploading = false;
async function onVrFileAttachmentChange(inputEl) {
  const files = Array.from(inputEl.files || []);
  inputEl.value = '';
  if (!files.length) return;
  if (vrAttachmentUploading) return alert('⏳ Đang tải tệp, vui lòng đợi tải xong rồi thử lại.');
  const remaining = 10 - vrPendingAttachments.length;
  if (remaining <= 0) return alert('⛔ Đã đủ tối đa 10 tệp đính kèm — xoá bớt tệp cũ trước khi thêm mới.');
  const toUpload = files.slice(0, remaining);
  const overflowCount = files.length - toUpload.length;

  vrAttachmentUploading = true;
  const failed = [];
  try {
    for (const file of toUpload) {
      try {
        const data = await uploadFileToServer(file, 'operationRepair');
        vrPendingAttachments.push({
          fileUrl: data.fileUrl, fileName: data.fileName || file.name, fileType: data.fileType || file.type,
          uploadedByName: currentUser?.name || '', uploadedAt: new Date().toISOString()
        });
      } catch (err) { failed.push(`${file.name}: ${err.message}`); }
    }
  } finally { vrAttachmentUploading = false; }
  renderVrAttachmentChips();

  const notices = [];
  if (failed.length) notices.push(`⛔ ${failed.length} tệp tải lỗi:\n${failed.join('\n')}`);
  if (overflowCount > 0) notices.push(`⚠️ Bỏ qua ${overflowCount} tệp — chỉ nhận tối đa 10 tệp đính kèm.`);
  if (notices.length) alert(notices.join('\n\n'));
}
function removeVrAttachment(idx) {
  vrPendingAttachments.splice(idx, 1);
  renderVrAttachmentChips();
}
function renderVrAttachmentChips() {
  const chipEl = document.getElementById('vrFileChip');
  if (!chipEl) return;
  chipEl.innerHTML = vrPendingAttachments.map((a, idx) => `<span class="inline-flex items-center gap-1 bg-gray-100 border rounded px-2 py-0.5 text-[11px]">📎 ${escapeHtml(a.fileName)}<button type="button" class="text-red-600 font-bold hover:text-red-800" title="Xoá tệp này" data-op="removeVrAttachment" data-arg0="${idx}">✕</button></span>`).join('');
}

async function submitOperationRepair(e) {
  e.preventDefault();
  if (!canCreateOperationRepairClient(currentUser)) return alert('⛔ Bạn không có quyền tạo đề xuất sửa chữa siêu thị!');
  const code = document.getElementById('vrCode').value.trim();
  const storeName = document.getElementById('vrStoreName').value.trim();
  const title = document.getElementById('vrTitle').value.trim();
  // "Ngân Sách Phê Duyệt" (Danh Mục Đầu Tư) — field DUY NHẤT còn lại cho ngân sách hồ sơ (đợt gỡ bỏ hẳn
  // field cũ "Chi Phí Phê Duyệt"), cùng lý do vsoApprovedBudget.
  const approvedBudget = getMoneyValue(document.getElementById('vrApprovedBudget'));
  const supplier = document.getElementById('vrSupplier').value.trim();
  // Người Phụ Trách — field MỚI hoàn toàn cho operationRepairs, cùng picker sdd* vừa thêm cho
  // operationStoreOpenings ở trên.
  const vrPersonInChargeText = document.getElementById('vrPersonInChargeInput').value.trim();
  const personInCharge = document.getElementById('vrPersonInChargeUsername').value || '';
  if (vrPersonInChargeText && !personInCharge) {
    return alert('Vui lòng chọn đúng người phụ trách từ danh sách gợi ý (gõ tên hoặc tài khoản để tìm)!');
  }
  const description = document.getElementById('vrDescription').value.trim();

  if (!vrPendingAttachments.length) return alert('Vui lòng tải lên ít nhất 1 tệp đính kèm!');
  const attachments = vrPendingAttachments.slice();
  const { fileUrl, fileName, fileType } = attachments[0];

  let customData;
  try {
    customData = await collectDynamicFieldsData('OPERATION_REPAIR');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const payload = { code, storeName, title, approvedBudget, supplier, personInCharge, description, fileUrl, fileName, fileType, attachments, customData };
  let newItem;
  try {
    const result = await callCreateAction('operationRepairs', payload);
    newItem = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }

  DB.operationRepairs.unshift(newItem);
  logSystemAction(OPERATION_KIND_META.operationRepairs.logModule, 'CREATE', `Tạo đề xuất sửa chữa siêu thị [${newItem.code} - ${storeName}]`, 'SUCCESS', newItem.code);
  // Mục H — cùng lý do đã bỏ notifyOperationApprovalNeeded() ở submitOperationStoreOpening() trên.

  alert('✅ Đã lưu đề xuất sửa chữa siêu thị thành công!');
  resetOperationRepairForm();
  closeOperationRepairForm(); // về Danh Sách để thấy hồ sơ vừa lưu
  renderOperationList('operationRepairs');
  // Mục G — cùng lý do đã thêm ở submitOperationStoreOpening() trên.
  setOperationStoreSubTab('ESTIMATE');
  openOperationEstimateModal('operationRepairs', newItem.id);
}

// resetOperationRepairForm() — cùng lý do resetOperationStoreOpenForm() ở trên.
function resetOperationRepairForm() {
  const formEl = document.getElementById('operationRepairForm');
  if (!formEl) return;
  formEl.reset();
  document.getElementById('vrCode').value = generateOperationRepairCode();
  vrPendingAttachments = [];
  document.getElementById('vrFile').value = '';
  const chipEl = document.getElementById('vrFileChip');
  if (chipEl) chipEl.innerHTML = '';
}

// Thu gọn form "Tạo Đề Xuất Sửa Chữa Siêu Thị" (10/2026) — cùng khuôn openOperationOrderForm() ở trên.
function openOperationRepairForm() {
  resetOperationRepairForm();
  document.getElementById('operationRepairForm').classList.remove('hidden');
}
function closeOperationRepairForm() {
  document.getElementById('operationRepairForm').classList.add('hidden');
}

// A2 (11/2026, yêu cầu QA "có chức năng xóa/hủy Đề xuất") — gọi route /operationRepairs/:id/cancel (lib/
// recordActions.js cancelOperationRecord()), KHÔNG xoá vật lý (rejectOperationDelete() vẫn chặn xoá như
// cũ). Dùng showConfirmModal() dùng chung thay vì confirm() trình duyệt, cùng khuôn mọi action nguy hiểm
// khác trong module này.
function cancelOperationRepairClient(id) {
  const o = DB.operationRepairs.find(x => x.id === id);
  if (!o) return;
  showConfirmModal({
    title: '🚫 Xác Nhận Hủy Đề Xuất',
    bodyHTML: `<p>Bạn có chắc chắn muốn <b>hủy</b> đề xuất sửa chữa "<b>${escapeHtml(o.title)}</b>" (${escapeHtml(o.code)})?</p><p class="mt-2 text-gray-600">Hồ sơ sẽ chuyển sang trạng thái "Đã hủy" — KHÔNG xoá dữ liệu, vẫn tra cứu lại được.</p>`,
    confirmLabel: 'Hủy Đề Xuất',
    onConfirm: async () => {
      try {
        const result = await callRecordAction('operationRepairs', id, 'cancel', {});
        const idx = DB.operationRepairs.findIndex(x => x.id === id);
        if (idx !== -1) DB.operationRepairs[idx] = result.item;
        logSystemAction(OPERATION_KIND_META.operationRepairs.logModule, 'CANCEL', `Hủy đề xuất sửa chữa siêu thị [${o.code}]`, 'SUCCESS', o.code);
        alert('✅ Đã hủy đề xuất!');
        closeOperationProcessModal();
        renderOperationList('operationRepairs');
      } catch (err) { alert(`⛔ ${err.message}`); }
    }
  });
}

// A3 (11/2026, yêu cầu QA "có chức năng sửa Đề xuất") — modal riêng #editOperationRepairModal
// (public/index.html), mirror pattern attachments tải-ngay-khi-chọn của form Tạo ở trên (mảng JS RIÊNG
// editVrPendingAttachments, không dùng chung vrPendingAttachments để tránh lẫn giữa 2 form mở đồng thời).
let editVrPendingAttachments = [];
let editVrAttachmentUploading = false;
function openEditOperationRepairModal(id) {
  const o = DB.operationRepairs.find(x => x.id === id);
  if (!o) return;
  if (!canManageOperationRecordClient(currentUser, 'operationRepairs', o)) return alert('⛔ Bạn không có quyền sửa hồ sơ này!');
  if (o.status === 'CANCELLED') return alert('⛔ Hồ sơ đã hủy, không thể sửa!');
  document.getElementById('editVrId').value = id;
  document.getElementById('editVrTitle').value = o.title || '';
  document.getElementById('editVrApprovedBudget').value = o.approvedBudget != null ? Number(o.approvedBudget).toLocaleString('vi-VN') : '';
  document.getElementById('editVrDescription').value = o.description || '';
  editVrPendingAttachments = (o.attachments || []).slice();
  renderEditVrAttachmentChips();
  const hasWorkItems = getOperationWorkItemsForRecord('operationRepairs', id).length > 0;
  document.getElementById('editVrLockedNote').classList.toggle('hidden', !hasWorkItems);
  document.getElementById('editVrTitle').disabled = hasWorkItems;
  document.getElementById('editVrApprovedBudget').disabled = hasWorkItems;
  document.getElementById('editVrTitle').classList.toggle('bg-gray-100', hasWorkItems);
  document.getElementById('editVrApprovedBudget').classList.toggle('bg-gray-100', hasWorkItems);
  document.getElementById('editOperationRepairModal').classList.remove('hidden');
}
function closeEditOperationRepairModal() {
  document.getElementById('editOperationRepairModal').classList.add('hidden');
}
async function onEditVrFileAttachmentChange(inputEl) {
  const files = Array.from(inputEl.files || []);
  inputEl.value = '';
  if (!files.length) return;
  if (editVrAttachmentUploading) return alert('⏳ Đang tải tệp, vui lòng đợi tải xong rồi thử lại.');
  const remaining = 10 - editVrPendingAttachments.length;
  if (remaining <= 0) return alert('⛔ Đã đủ tối đa 10 tệp đính kèm — xoá bớt tệp cũ trước khi thêm mới.');
  const toUpload = files.slice(0, remaining);
  const overflowCount = files.length - toUpload.length;
  editVrAttachmentUploading = true;
  const failed = [];
  try {
    for (const file of toUpload) {
      try {
        const data = await uploadFileToServer(file, 'operationRepair');
        editVrPendingAttachments.push({
          fileUrl: data.fileUrl, fileName: data.fileName || file.name, fileType: data.fileType || file.type,
          uploadedByName: currentUser?.name || '', uploadedAt: new Date().toISOString()
        });
      } catch (err) { failed.push(`${file.name}: ${err.message}`); }
    }
  } finally { editVrAttachmentUploading = false; }
  renderEditVrAttachmentChips();
  const notices = [];
  if (failed.length) notices.push(`⛔ ${failed.length} tệp tải lỗi:\n${failed.join('\n')}`);
  if (overflowCount > 0) notices.push(`⚠️ Bỏ qua ${overflowCount} tệp — chỉ nhận tối đa 10 tệp đính kèm.`);
  if (notices.length) alert(notices.join('\n\n'));
}
function removeEditVrAttachment(idx) {
  editVrPendingAttachments.splice(idx, 1);
  renderEditVrAttachmentChips();
}
function renderEditVrAttachmentChips() {
  const chipEl = document.getElementById('editVrFileChip');
  if (!chipEl) return;
  chipEl.innerHTML = editVrPendingAttachments.map((a, idx) => `<span class="inline-flex items-center gap-1 bg-gray-100 border rounded px-2 py-0.5 text-[11px]">📎 ${escapeHtml(a.fileName)}<button type="button" class="text-red-600 font-bold hover:text-red-800" title="Xoá tệp này" data-op="removeEditVrAttachment" data-arg0="${idx}">✕</button></span>`).join('');
}
async function submitEditOperationRepair() {
  const id = Number(document.getElementById('editVrId').value);
  if (!Number.isFinite(id)) return;
  const titleEl = document.getElementById('editVrTitle');
  const budgetEl = document.getElementById('editVrApprovedBudget');
  const payload = {
    title: titleEl.disabled ? undefined : titleEl.value.trim(),
    approvedBudget: budgetEl.disabled ? undefined : getMoneyValue(budgetEl),
    description: document.getElementById('editVrDescription').value.trim(),
    attachments: editVrPendingAttachments
  };
  try {
    const result = await callRecordAction('operationRepairs', id, 'update', payload);
    const idx = DB.operationRepairs.findIndex(x => x.id === id);
    if (idx !== -1) DB.operationRepairs[idx] = result.item;
    logSystemAction(OPERATION_KIND_META.operationRepairs.logModule, 'UPDATE', `Sửa đề xuất sửa chữa siêu thị [${result.item.code}]`, 'SUCCESS', result.item.code);
    alert('✅ Đã lưu thay đổi!');
    closeEditOperationRepairModal();
    closeOperationProcessModal();
    renderOperationList('operationRepairs');
  } catch (err) { alert(`⛔ ${err.message}`); }
}

// A2/A3 mirror cho "Mở Mới" Siêu Thị (11/2026, yêu cầu người dùng "với mở mới siêu thi tôi cũng muốn có
// nút sửa và mở mới như sửa chữa") — cùng khuôn cancelOperationRepairClient()/openEditOperationRepairModal()
// ở trên, khác field (storeName/address/area/expectedOpenDate/personInCharge/note, KHÔNG có title/
// description/attachments — operationStoreOpenings chỉ có 1 fileUrl duy nhất, không sửa file đợt này).
function cancelOperationStoreOpeningClient(id) {
  const o = DB.operationStoreOpenings.find(x => x.id === id);
  if (!o) return;
  showConfirmModal({
    title: '🚫 Xác Nhận Hủy Đề Xuất',
    bodyHTML: `<p>Bạn có chắc chắn muốn <b>hủy</b> đề xuất mở mới siêu thị "<b>${escapeHtml(o.storeName)}</b>" (${escapeHtml(o.code)})?</p><p class="mt-2 text-gray-600">Hồ sơ sẽ chuyển sang trạng thái "Đã hủy" — KHÔNG xoá dữ liệu, vẫn tra cứu lại được.</p>`,
    confirmLabel: 'Hủy Đề Xuất',
    onConfirm: async () => {
      try {
        const result = await callRecordAction('operationStoreOpenings', id, 'cancel', {});
        const idx = DB.operationStoreOpenings.findIndex(x => x.id === id);
        if (idx !== -1) DB.operationStoreOpenings[idx] = result.item;
        logSystemAction(OPERATION_KIND_META.operationStoreOpenings.logModule, 'CANCEL', `Hủy đề xuất mở mới siêu thị [${o.code}]`, 'SUCCESS', o.code);
        alert('✅ Đã hủy đề xuất!');
        closeOperationProcessModal();
        renderOperationList('operationStoreOpenings');
      } catch (err) { alert(`⛔ ${err.message}`); }
    }
  });
}
function openEditOperationStoreOpeningModal(id) {
  const o = DB.operationStoreOpenings.find(x => x.id === id);
  if (!o) return;
  if (!canManageOperationRecordClient(currentUser, 'operationStoreOpenings', o)) return alert('⛔ Bạn không có quyền sửa hồ sơ này!');
  if (o.status === 'CANCELLED') return alert('⛔ Hồ sơ đã hủy, không thể sửa!');
  populateSystemUsersDatalist();
  document.getElementById('editVsoId').value = id;
  document.getElementById('editVsoStoreName').value = o.storeName || '';
  document.getElementById('editVsoAddress').value = o.address || '';
  document.getElementById('editVsoArea').value = o.area || '';
  document.getElementById('editVsoApprovedBudget').value = o.approvedBudget != null ? Number(o.approvedBudget).toLocaleString('vi-VN') : '';
  document.getElementById('editVsoOpenDate').value = o.expectedOpenDate ? new Date(o.expectedOpenDate).toISOString().slice(0, 10) : '';
  document.getElementById('editVsoPersonInChargeInput').value = (o.personInChargeName && o.personInCharge) ? `${o.personInChargeName} — (${o.personInCharge})` : '';
  document.getElementById('editVsoPersonInChargeUsername').value = o.personInCharge || '';
  document.getElementById('editVsoNote').value = o.note || '';
  const hasWorkItems = getOperationWorkItemsForRecord('operationStoreOpenings', id).length > 0;
  document.getElementById('editVsoLockedNote').classList.toggle('hidden', !hasWorkItems);
  ['editVsoStoreName', 'editVsoAddress', 'editVsoArea', 'editVsoApprovedBudget', 'editVsoOpenDate'].forEach(fid => {
    const el = document.getElementById(fid);
    el.disabled = hasWorkItems;
    el.classList.toggle('bg-gray-100', hasWorkItems);
  });
  document.getElementById('editOperationStoreOpeningModal').classList.remove('hidden');
}
function closeEditOperationStoreOpeningModal() {
  document.getElementById('editOperationStoreOpeningModal').classList.add('hidden');
}
// Đăng ký TƯỜNG MINH ở OP_CHANGE_ACTIONS (dưới cuối file) — registry riêng bindOperationDelegation()
// không tự soi window[fnName] như bindCspDelegation() chung, cùng lớp lưu ý mọi entry resolveVsoXxx/
// resolveVrXxx khác trong file này.
function resolveEditVsoPersonInChargeInput(rawValue) {
  const m = rawValue.match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('editVsoPersonInChargeUsername').value = m ? m[2].trim() : '';
}
async function submitEditOperationStoreOpening() {
  const id = Number(document.getElementById('editVsoId').value);
  if (!Number.isFinite(id)) return;
  const storeNameEl = document.getElementById('editVsoStoreName');
  const addressEl = document.getElementById('editVsoAddress');
  const areaEl = document.getElementById('editVsoArea');
  const budgetEl = document.getElementById('editVsoApprovedBudget');
  const openDateEl = document.getElementById('editVsoOpenDate');
  const payload = {
    storeName: storeNameEl.disabled ? undefined : storeNameEl.value.trim(),
    address: addressEl.disabled ? undefined : addressEl.value.trim(),
    area: areaEl.disabled ? undefined : (Number(areaEl.value) || 0),
    approvedBudget: budgetEl.disabled ? undefined : getMoneyValue(budgetEl),
    expectedOpenDate: openDateEl.disabled ? undefined : openDateEl.value,
    personInCharge: document.getElementById('editVsoPersonInChargeUsername').value || '',
    note: document.getElementById('editVsoNote').value.trim()
  };
  try {
    const result = await callRecordAction('operationStoreOpenings', id, 'update', payload);
    const idx = DB.operationStoreOpenings.findIndex(x => x.id === id);
    if (idx !== -1) DB.operationStoreOpenings[idx] = result.item;
    logSystemAction(OPERATION_KIND_META.operationStoreOpenings.logModule, 'UPDATE', `Sửa đề xuất mở mới siêu thị [${result.item.code}]`, 'SUCCESS', result.item.code);
    alert('✅ Đã lưu thay đổi!');
    closeEditOperationStoreOpeningModal();
    closeOperationProcessModal();
    renderOperationList('operationStoreOpenings');
  } catch (err) { alert(`⛔ ${err.message}`); }
}

function notifyOperationApprovalNeeded(kind, item) {
  const meta = OPERATION_KIND_META[kind];
  const wfConfig = meta.resolveWfConfigForItem(item);
  const approvers = resolveEffectiveStepApprovers(wfConfig, 1, operationOrderStoreApproverFilterFor(item));
  if (approvers.length) {
    notifyUsersByEmail(meta.logModule, 'NOTIFY_APPROVAL_NEEDED', item.code, approvers,
      `[VPDT] ${meta.subLabel} ${item.code} cần bạn phê duyệt`,
      buildApprovalNeededEmailBody({
        ticketType: meta.subLabel, ticketNumber: item.code, summary: meta.titleField(item),
        creatorName: item.creatorName, creatorDept: item.dept, createdAt: item.createdAt,
        stepName: 'Bước 1'
      }));
  }
}

function onOperationOrderFilterChange() { resetListPage('operationOrder'); renderOperationList('operationOrders'); }
function onOperationStoreOpenFilterChange() { resetListPage('operationStoreOpen'); renderOperationList('operationStoreOpenings'); }
function onOperationRepairFilterChange() { resetListPage('operationRepair'); renderOperationList('operationRepairs'); }

function resetOperationOrderFilters() {
  document.getElementById('filterStatusOperationOrder').value = '';
  document.getElementById('filterLocationOperationOrder').value = '';
  document.getElementById('filterFromDateOperationOrder').value = '';
  document.getElementById('filterToDateOperationOrder').value = '';
  document.getElementById('filterKeywordOperationOrder').value = '';
  resetListPage('operationOrder');
  renderOperationList('operationOrders');
}
function resetOperationStoreOpenFilters() {
  document.getElementById('filterStatusOperationStoreOpen').value = '';
  document.getElementById('filterFromDateOperationStoreOpen').value = '';
  document.getElementById('filterToDateOperationStoreOpen').value = '';
  document.getElementById('filterKeywordOperationStoreOpen').value = '';
  resetListPage('operationStoreOpen');
  renderOperationList('operationStoreOpenings');
}
function resetOperationRepairFilters() {
  document.getElementById('filterStatusOperationRepair').value = '';
  document.getElementById('filterFromDateOperationRepair').value = '';
  document.getElementById('filterToDateOperationRepair').value = '';
  document.getElementById('filterKeywordOperationRepair').value = '';
  resetListPage('operationRepair');
  renderOperationList('operationRepairs');
}
function filterOperationOrderByCard(status) { applyDashboardCardFilter({ filterStatusOperationOrder: status }, 'operationOrder', () => renderOperationList('operationOrders')); }
function filterOperationStoreOpenByCard(status) { applyDashboardCardFilter({ filterStatusOperationStoreOpen: status }, 'operationStoreOpen', () => renderOperationList('operationStoreOpenings')); }
function filterOperationRepairByCard(status) { applyDashboardCardFilter({ filterStatusOperationRepair: status }, 'operationRepair', () => renderOperationList('operationRepairs')); }

const OPERATION_FILTER_PREFIX = { operationOrders: 'OperationOrder', operationStoreOpenings: 'OperationStoreOpen', operationRepairs: 'OperationRepair' };

// Hàm render DÙNG CHUNG cho cả 3 luồng — build dòng bảng riêng theo kind (buildOperationRowCells()),
// còn khung lọc/phân trang/dashboard card/quyền xem đều giống hệt nhau (forceOwnDept: chỉ chính người
// tạo + admin + approver theo dept-workflow của phòng ban đó mới thấy).
// operationStoreOpenings/operationRepairs (KHÔNG operationOrders, vẫn giữ nguyên quy trình duyệt cũ) —
// dashboard card + ô lọc "Trạng Thái" dùng đúng 5 mốc vòng đời mới (operationRecordStageStatus()).
const OPERATION_STORE_OR_REPAIR = new Set(['operationStoreOpenings', 'operationRepairs']);

function renderOperationList(kind) {
  const meta = OPERATION_KIND_META[kind];
  const tbody = document.getElementById(meta.tableBody);
  if (!tbody) return;
  const isStoreOrRepair = OPERATION_STORE_OR_REPAIR.has(kind);

  const fp = OPERATION_FILTER_PREFIX[kind];
  const statusFilter = document.getElementById(`filterStatus${fp}`)?.value || '';
  const fromDate = document.getElementById(`filterFromDate${fp}`)?.value || '';
  const toDate = document.getElementById(`filterToDate${fp}`)?.value || '';
  const keywordInputEl = document.getElementById(`filterKeyword${fp}`);
  const keyword = (keywordInputEl?.value || '').trim();
  // Lọc "Nơi Nhận" (siêu thị/kho nhận hàng) — CHỈ operationOrders có field receivingLocationName (đợt PDF
  // autofill), 2 kind kia không có select tương ứng nên document.getElementById luôn null -> '' -> không
  // lọc gì (an toàn, không cần if riêng). Xem populateOperationOrderLocationOptions() ngay dưới đây.
  const locationFilter = kind === 'operationOrders' ? (document.getElementById('filterLocationOperationOrder')?.value || '') : '';

  const canView = (o) => currentUser.perms?.admin || o.creator === currentUser.username || isApproverForDeptWorkflow(meta.resolveWfConfigForItem(o), currentUser.username, operationOrderStoreApproverFilterFor(o));
  let scoped = meta.list().filter(canView);
  // Đơn Hàng (operationOrders) — TÁCH RIÊNG "Đặt Hàng Tại Siêu Thị"/"Đặt Hàng Tại HO" (đợt "Tách Đơn
  // Hàng Siêu Thị/HO"): sub-tab đang mở (activeOperationOrderSubTab, module-scope) quyết định chỉ hiện
  // ĐÚNG loại đó — cùng khuôn activeItPriceSubTab lọc DB.itPriceApprovals theo priceType. Hồ sơ CŨ chưa
  // có orderLocationType (trước đợt tách) coi như 'HO' (khớp migrateOperationOrdersDefaultLocationType()
  // ở seedDefaults.js) — KHÔNG lọc gì khi đang ở sub-tab 'REPORT' (hàm này không được gọi lúc đó, nhưng
  // giữ điều kiện tường minh phòng khi có nơi khác gọi renderOperationList('operationOrders') trực tiếp).
  if (kind === 'operationOrders' && (activeOperationOrderSubTab === 'STORE' || activeOperationOrderSubTab === 'HO')) {
    scoped = scoped.filter(o => (o.orderLocationType === 'STORE' ? 'STORE' : 'HO') === activeOperationOrderSubTab);
  }
  const stageOf = (o) => operationRecordStageStatus(kind, o);
  if (kind === 'operationOrders') populateOperationOrderLocationOptions(scoped, 'filterLocationOperationOrder');

  const dashCards = isStoreOrRepair ? [
    { key: '', label: 'Tổng Số', count: scoped.length, colorClass: 'border-l-blue-500' },
    { key: 'LAP', label: OPERATION_STAGE_LABELS.LAP, count: scoped.filter(o => stageOf(o) === 'LAP').length, colorClass: 'border-l-gray-400' },
    { key: 'DANH_MUC_DAU_TU', label: OPERATION_STAGE_LABELS.DANH_MUC_DAU_TU, count: scoped.filter(o => stageOf(o) === 'DANH_MUC_DAU_TU').length, colorClass: 'border-l-cyan-500' },
    { key: 'DANH_SACH_CONG_VIEC', label: OPERATION_STAGE_LABELS.DANH_SACH_CONG_VIEC, count: scoped.filter(o => stageOf(o) === 'DANH_SACH_CONG_VIEC').length, colorClass: 'border-l-amber-500' },
    { key: 'NGHIEM_THU', label: OPERATION_STAGE_LABELS.NGHIEM_THU, count: scoped.filter(o => stageOf(o) === 'NGHIEM_THU').length, colorClass: 'border-l-emerald-500' },
    { key: 'DONG_HO_SO', label: OPERATION_STAGE_LABELS.DONG_HO_SO, count: scoped.filter(o => stageOf(o) === 'DONG_HO_SO').length, colorClass: 'border-l-indigo-500' }
  ] : [
    { key: '', label: 'Tổng Số', count: scoped.length, colorClass: 'border-l-blue-500' },
    { key: 'PENDING', label: 'Đang Chờ Duyệt', count: scoped.filter(o => o.status === 'PENDING').length, colorClass: 'border-l-yellow-500' },
    // "Đã Phê Duyệt" (11/2026, thay cho 2 thẻ Chờ Nhập Hàng/Đã Nhập Hàng — luồng Nhập/Hủy Hàng đã TẮT HẲN
    // từ đợt "Đặt Hàng NCC: dừng hẳn ở APPROVED" nên 2 thẻ đó LUÔN ~0, không còn ý nghĩa gì, người dùng
    // yêu cầu bỏ đi + thêm thẻ này). Đếm theo OP_ORDER_APPROVED_FAMILY (định nghĩa SẴN CÓ ở
    // computeOperationOrderReportStats() bên dưới, dùng chung cho cả 2 nơi) — KHÔNG chỉ đếm literal
    // status==='APPROVED' vì hồ sơ CŨ (tạo trước khi tắt luồng Nhập Hàng) có thể vẫn đang ở
    // AWAITING_RECEIPT/RECEIVED/RECEIPT_CANCELLED, cả 3 đều ĐÃ qua duyệt, không được bỏ sót khỏi đếm này.
    { key: 'APPROVED_FAMILY', label: 'Đã Phê Duyệt', count: scoped.filter(o => OP_ORDER_APPROVED_FAMILY.has(o.status)).length, colorClass: 'border-l-green-500' },
    { key: 'REJECTED', label: 'Bị Từ Chối', count: scoped.filter(o => o.status === 'REJECTED').length, colorClass: 'border-l-red-500' }
  ];
  const dashEl = document.getElementById(meta.dashboardCards);
  if (dashEl) dashEl.innerHTML = buildDashboardCardsHTML(dashCards, statusFilter, `filter${fp}ByCard`);

  const list = scoped.filter(o => {
    if (statusFilter) {
      if (isStoreOrRepair) { if (stageOf(o) !== statusFilter) return false; }
      // APPROVED_FAMILY (11/2026) — giá trị lọc TỔNG HỢP khớp thẻ dashboard "Đã Phê Duyệt" ở trên (cả
      // literal 'APPROVED' lẫn 3 trạng thái cũ AWAITING_RECEIPT/RECEIVED/RECEIPT_CANCELLED của hồ sơ
      // trước khi tắt luồng Nhập Hàng) — KHÔNG so khớp literal như các giá trị khác, phải đối chiếu cả
      // tập OP_ORDER_APPROVED_FAMILY để đúng với số đếm đã hiện trên thẻ.
      else if (statusFilter === 'APPROVED_FAMILY') { if (!OP_ORDER_APPROVED_FAMILY.has(o.status)) return false; }
      else if (o.status !== statusFilter) return false;
    }
    if (!isInDateRange(o.createdAt, fromDate, toDate)) return false;
    if (locationFilter && (o.receivingLocationName || '') !== locationFilter) return false;
    if (!matchesAnyKeyword([o.code, meta.titleField(o), o.creatorName, o.creator, o.dept, o.receivingLocationName, o.supplier, o.note, o.personInChargeName, ...customDataSearchValues(o.customData)], keywordInputEl?._multiKeywords, keyword)) return false;
    return true;
  });

  document.getElementById(`paginationContainer_${meta.pagKey}`).innerHTML = buildPaginationBoxHTML(meta.pagKey, `renderOperation${kind === 'operationOrders' ? 'Order' : kind === 'operationStoreOpenings' ? 'StoreOpening' : 'Repair'}List`);
  const pageList = paginateList(meta.pagKey, sortByCreatedAtDesc(list), `renderOperation${kind === 'operationOrders' ? 'Order' : kind === 'operationStoreOpenings' ? 'StoreOpening' : 'Repair'}List`, meta.subLabel.toLowerCase());

  // Nút "🔄 Làm Mới" (11/2026) — cập nhật mốc "Cập nhật lúc..." ĐÚNG màn đang render (meta.lastUpdatedId
  // phân biệt theo kind) ở MỌI lượt gọi hàm này (kể cả lượt chỉ đổi bộ lọc/trang, không tải gì mới — cùng
  // tinh thần updateApprovalHubLastUpdatedLabel()), nên đặt TRƯỚC nhánh rỗng bên dưới để không bỏ sót.
  moduleRefreshLastUpdatedLabel(meta.lastUpdatedId);

  if (pageList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">Chưa có ${meta.subLabel.toLowerCase()} nào.</td></tr>`;
    return;
  }

  tbody.innerHTML = pageList.map(o => buildOperationRowHTML(kind, o)).join('');
}
function renderOperationOrderList() { renderOperationList('operationOrders'); }
function renderOperationStoreOpeningList() { renderOperationList('operationStoreOpenings'); }
function renderOperationRepairList() { renderOperationList('operationRepairs'); }
// Nút "🔄 Làm Mới" (11/2026, theo yêu cầu người dùng — mirror ĐÚNG refreshApprovalHubManually(), xem
// refreshModuleScreen()/moduleRefreshLastUpdatedLabel() ở core.js): 3 hàm RIÊNG cho 3 kind dù dùng CHUNG
// 1 renderOperationList(kind) — mỗi nút chỉ gọi đúng renderFn của kind đang đứng (renderOperationOrderList/
// renderOperationStoreOpeningList/renderOperationRepairList, đã khai ngay trên), không để 1 nút chạy nhầm
// sang kind khác.
async function refreshOperationOrderList() {
  await refreshModuleScreen(document.getElementById('opOrderRefreshBtn'), renderOperationOrderList);
  moduleRefreshLastUpdatedLabel('opOrderLastUpdated');
}
async function refreshOperationStoreOpeningList() {
  await refreshModuleScreen(document.getElementById('opStoreOpenRefreshBtn'), renderOperationStoreOpeningList);
  moduleRefreshLastUpdatedLabel('opStoreOpenLastUpdated');
}
async function refreshOperationRepairList() {
  await refreshModuleScreen(document.getElementById('opRepairRefreshBtn'), renderOperationRepairList);
  moduleRefreshLastUpdatedLabel('opRepairLastUpdated');
}

function buildOperationRowHTML(kind, o) {
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, form có điều kiện phê duyệt — theo phản hồi người dùng
  // "Cảnh báo nhé"): resolveWfConfigForItem(o) trả về null khi mức/phòng ban CHƯA được admin cấu hình
  // quy trình phê duyệt nào — hồ sơ đó kẹt PENDING vĩnh viễn (chỉ admin duyệt được, canApproveStep()
  // luôn cho admin bỏ qua mọi cấu hình). Trước đây fallback `{approvers:{1:['admin']}}` NGAY LẬP TỨC
  // (chỉ để tính đúng canApprove cho admin, không đổi hành vi) khiến admin không hề biết đây là 1 hồ sơ
  // "mồ côi" quy trình — hiện y hệt 1 hồ sơ đang chờ duyệt bình thường. Giữ nguyên rawWfConfig để phân
  // biệt, chỉ fallback SAU khi đã ghi nhận cờ cảnh báo.
  // tierConfigMissing: đơn "Đặt Hàng Tại Siêu Thị" ở 1 MỨC chưa được cấu hình mẫu quy trình — từ đợt
  // audit chuyên sâu 12 cụm, resolveOperationOrderWorkflowConfigForItemClient() (core.js) KHÔNG còn trả
  // null cho trường hợp này (phải mirror đúng WF mặc định 1 bước của server, nếu không người duyệt hợp
  // lệ theo Quy Trình Đặt Hàng Siêu Thị sẽ không thấy nút Duyệt) — cờ này giữ nguyên cảnh báo cho admin.
  const rawWfConfig = OPERATION_KIND_META[kind].resolveWfConfigForItem(o);
  const wfConfigMissing = (!rawWfConfig || rawWfConfig.tierConfigMissing === true) && o.status === 'PENDING';
  const wfConfig = rawWfConfig || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
  const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, o.currentStep, operationOrderStoreApproverFilterFor(o));
  const canApprove = (o.status === 'PENDING') && canApproveStep(currentUser, currentStepApprovers, o.history, o.currentStep);
  const wfMissingWarningHTML = wfConfigMissing
    ? `<div class="text-[10px] font-bold text-red-600 mt-0.5" title="Chưa cấu hình quy trình phê duyệt cho mức/phòng ban này — chỉ Quản Trị Viên mới duyệt được">⚠️ Chưa cấu hình duyệt</div>`
    : '';

  let primaryBtnHTML;
  const secondaryOptions = [];
  // "Sửa & Gửi Lại" (Bổ Sung) CHỈ còn cho operationOrders — operationStoreOpenings/operationRepairs
  // không bao giờ vào lại DRAFT nữa (Mục H) nên BOSUNG_MODULE_META không còn khai 2 kind này; giữ điều
  // kiện `kind === 'operationOrders'` tường minh ở đây để tránh gọi openBosungEditModal() với 1 kind
  // BOSUNG_MODULE_META không có (crash) nếu status của 2 kind kia lỡ lệch dữ liệu ở đâu đó.
  if (kind === 'operationOrders' && o.status === 'DRAFT' && o.creator === currentUser.username) {
    primaryBtnHTML = `<button data-op="openBosungEditModal" data-kind="${kind}" data-id="${o.id}" class="px-2.5 py-1 bg-gray-600 text-white rounded text-xs hover:opacity-90 font-bold">✏️ Sửa &amp; Gửi Lại</button>`;
  } else {
    primaryBtnHTML = canApprove
      ? `<button data-op="openOperationProcessModal" data-kind="${kind}" data-id="${o.id}" class="px-2.5 py-1 bg-emerald-600 text-white rounded text-xs hover:opacity-90 font-bold">✍️ Xử lý / Duyệt</button>`
      : `<button data-op="openOperationProcessModal" data-kind="${kind}" data-id="${o.id}" class="px-2.5 py-1 bg-gray-600 text-white rounded text-xs hover:opacity-90 font-bold">👁️ Xem chi tiết</button>`;
  }
  // "Hồ sơ Mở Mới/Sửa Chữa Siêu Thị sau khi lập xong không được xoá" — nút Xoá CHỈ còn ở operationOrders
  // (Đơn Hàng, không thuộc phạm vi thay đổi này). Server (routes/records.js) cũng chặn cứng route xoá
  // của 2 collection này rồi — ẩn nút ở đây chỉ là UX, không phải lớp bảo vệ duy nhất.
  if (currentUser.perms?.admin && kind === 'operationOrders') secondaryOptions.push({ value: 'delete', label: '🗑️ Xóa' });
  // "🖨️ Xem/Tải Phiếu Phê Duyệt" — CHỈ operationOrders (2 kind kia không qua phê duyệt, Mục H), chỉ hiện
  // sau khi đã phê duyệt hoàn tất (isOperationOrderPostApproval) và đúng người được xem (người tạo đơn,
  // người duyệt hoặc admin — canAccessOperationOrderApprovalSlip()).
  if (kind === 'operationOrders' && isOperationOrderPostApproval(o) && canAccessOperationOrderApprovalSlip(currentUser, o)) {
    secondaryOptions.push({ value: 'viewSlip', label: '👁️ Xem Phiếu' });
    secondaryOptions.push({ value: 'downloadSlip', label: '⬇️ Tải Phiếu' });
  }
  // "📥 Nhập Hàng"/"🚫 Hủy Nhập" — ĐÃ GỠ khỏi dropdown thao tác từng dòng ở đây (đợt "Duyệt Nhập/Hủy Đơn
  // Hàng tập trung"): 2 hành động này giờ CHỈ thực hiện được ở sub-tab "🧾 Duyệt Nhập/Hủy Đơn Hàng" riêng
  // (renderOperationOrderReceiptApprovalTab()), có phân quyền theo HO/Siêu Thị (operationOrderReceiptManage
  // {ho, stores}) thay vì hiện tràn lan ở mọi dòng cho bất kỳ ai canManageOperationOrderReceiptClient() cũ
  // cho phép — KHÔNG xoá hàm/route xử lý bên dưới (openOperationOrderReceiptActionModal()/runOperationOrderAction()
  // case 'receive-goods'/'cancel-receipt'/lib/recordActions.js), tab mới gọi lại ĐÚNG các hàm đó. Không
  // đụng "✅ Phê Duyệt"/"❌ Từ chối" (canApprove ở primaryBtnHTML phía trên) — cặp đó GIỮ NGUYÊN, đây là
  // quy trình duyệt nội bộ khác hẳn, đã xác nhận với người dùng KHÔNG thuộc phạm vi gỡ bỏ này.
  const dispatcherFnName = kind === 'operationOrders' ? 'runOperationOrderAction' : kind === 'operationStoreOpenings' ? 'runOperationStoreOpenAction' : 'runOperationRepairAction';
  const actionCell = buildActionCell(o.id, primaryBtnHTML, secondaryOptions, dispatcherFnName);
  const createdAtCellHTML = `<td class="border p-2 text-center whitespace-nowrap text-gray-500">${o.createdAt ? escapeHtml(o.createdAt) : (o.id ? escapeHtml(new Date(o.id).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })) : '')}</td>`;

  if (kind === 'operationOrders') {
    return `<tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-cyan-800">${escapeHtml(o.code)}</td>
      <td class="border p-2">${escapeHtml(o.dept)}<br><span class="text-xs text-gray-500">${escapeHtml(o.creatorName)}</span></td>
      <td class="border p-2"><div class="font-bold text-gray-800">${escapeHtml(o.title)}</div><div class="text-xs text-gray-500">NCC: ${escapeHtml(o.supplier || 'N/A')} — ${(o.items || []).length} hạng mục</div></td>
      <td class="border p-2 font-bold text-rose-600">${(o.amount || 0).toLocaleString('vi-VN')} VNĐ<div class="text-[11px] font-normal text-gray-400">${escapeHtml(operationOrderTierLabel((o.orderLocationType === 'STORE' ? 'STORE' : 'HO'), computeOperationOrderTierClient((o.orderLocationType === 'STORE' ? 'STORE' : 'HO'), computeOperationOrderAmountClient(o))))}</div></td>
      <td class="border p-2">${operationStatusBadge(o)}${wfMissingWarningHTML}</td>
      ${createdAtCellHTML}
      <td class="border p-2 text-center space-x-1">${actionCell}</td>
    </tr>`;
  }
  if (kind === 'operationStoreOpenings') {
    return `<tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-emerald-800">${escapeHtml(o.code)}</td>
      <td class="border p-2">${escapeHtml(o.dept)}<br><span class="text-xs text-gray-500">${escapeHtml(o.creatorName)}</span></td>
      <td class="border p-2"><div class="font-bold text-gray-800">${escapeHtml(o.storeName)}</div><div class="text-xs text-gray-500">${escapeHtml(o.address || '')}</div></td>
      <td class="border p-2"><div class="font-bold text-rose-600">${(o.approvedBudget !== undefined && o.approvedBudget !== null) ? `${Number(o.approvedBudget).toLocaleString('vi-VN')} VNĐ` : '(chưa nhập)'}</div><div class="text-xs text-gray-500">${o.expectedOpenDate ? new Date(o.expectedOpenDate).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Chưa xác định'}</div></td>
      <td class="border p-2">${operationStageBadge(operationRecordStageStatus(kind, o))}${wfMissingWarningHTML}</td>
      ${createdAtCellHTML}
      <td class="border p-2 text-center space-x-1">${actionCell}</td>
    </tr>`;
  }
  return `<tr class="hover:bg-gray-50 border-b">
    <td class="border p-2 font-mono font-bold text-amber-800">${escapeHtml(o.code)}</td>
    <td class="border p-2">${escapeHtml(o.dept)}<br><span class="text-xs text-gray-500">${escapeHtml(o.creatorName)}</span></td>
    <td class="border p-2"><div class="font-bold text-gray-800">${escapeHtml(o.storeName)}</div><div class="text-xs text-gray-500">${escapeHtml(o.title)}</div></td>
    <td class="border p-2 font-bold text-rose-600">${(o.approvedBudget !== undefined && o.approvedBudget !== null) ? `${Number(o.approvedBudget).toLocaleString('vi-VN')} VNĐ` : '(chưa nhập)'}</td>
    <td class="border p-2">${operationStageBadge(operationRecordStageStatus(kind, o))}${wfMissingWarningHTML}</td>
    ${createdAtCellHTML}
    <td class="border p-2 text-center space-x-1">${actionCell}</td>
  </tr>`;
}

function runOperationAction(kind, id, action) {
  switch (action) {
    case 'delete': deleteOperationAction(kind, id); break;
    case 'receive-goods': openOperationOrderReceiptActionModal(id, 'RECEIVE'); break;
    case 'cancel-receipt': openOperationOrderReceiptActionModal(id, 'CANCEL'); break;
    case 'viewSlip': if (kind === 'operationOrders') viewOperationOrderApprovalSlip(id); break;
    case 'downloadSlip': if (kind === 'operationOrders') downloadOperationOrderApprovalSlip(id); break;
  }
}
function runOperationOrderAction(id, action) { runOperationAction('operationOrders', id, action); }
function runOperationStoreOpenAction(id, action) { runOperationAction('operationStoreOpenings', id, action); }
function runOperationRepairAction(id, action) { runOperationAction('operationRepairs', id, action); }

function deleteOperationAction(kind, id) {
  const meta = OPERATION_KIND_META[kind];
  const item = meta.list().find(x => x.id === id);
  if (!item) return;
  deleteRecordAdminOnly(kind, id, `${meta.subLabel} ${item.code}`, () => {
    const arr = meta.list();
    const idx = arr.findIndex(x => x.id === id);
    if (idx !== -1) arr.splice(idx, 1);
    logSystemAction(meta.logModule, 'DELETE', `Xóa ${meta.subLabel.toLowerCase()} [${item.code}]`, 'SUCCESS', item.code);
    renderOperationList(kind);
  });
}

// --- Modal xử lý/duyệt dùng chung cho cả 3 luồng ---
let currentProcessingOperationKind = null;
let currentProcessingOperationId = null;

function buildOperationDetailsHTML(kind, o) {
  if (kind === 'operationOrders') {
    const itemsRows = (o.items || []).map((it, idx) => `
      <tr>
        <td class="border p-1 text-center">${idx + 1}</td>
        <td class="border p-1">${escapeHtml(it.name)}</td>
        <td class="border p-1 font-mono">${escapeHtml(it.productCode || '')}</td>
        <td class="border p-1 font-mono">${escapeHtml(it.barcode || '')}</td>
        <td class="border p-1">${escapeHtml(it.unit || '')}</td>
        <td class="border p-1 text-right">${it.qty}</td>
        <td class="border p-1 text-right">${(it.qtyReceived === null || it.qtyReceived === undefined) ? '' : it.qtyReceived}</td>
        <td class="border p-1 text-right">${(it.unitPrice || 0).toLocaleString('vi-VN')}</td>
        <td class="border p-1 text-right font-semibold">${(it.amount || 0).toLocaleString('vi-VN')}</td>
        <td class="border p-1">${escapeHtml(it.note || '')}</td>
      </tr>`).join('');
    // Khối "Thông tin từ phiếu đặt hàng NCC" (đợt "Đọc PDF Đơn Hàng tự động điền form") — CHỈ hiện khi có
    // ít nhất 1 field trong nhóm này (hồ sơ cũ trước đợt này/hồ sơ tạo tay không upload PDF sẽ không có
    // field nào -> ẩn hẳn khối, không hiện 1 dãy "N/A" vô nghĩa).
    const poFieldsPresent = [o.poNumber, o.orderDate, o.deliveryDate, o.ordererName, o.stationCode, o.supplierCode, o.supplierTaxCode, o.receivingLocationCode, o.receivingLocationName, o.deliveryAddress].some(v => v);
    const poBlock = poFieldsPresent ? `
      <div class="border-t pt-2 mt-2">
        <div class="font-semibold mb-1 text-xs">Thông tin từ phiếu đặt hàng NCC:</div>
        <div class="grid grid-cols-2 gap-2 text-xs bg-white p-2 rounded border">
          ${o.poNumber ? `<div><b>Số Đơn (NCC):</b> ${escapeHtml(o.poNumber)}</div>` : ''}
          ${o.orderDate ? `<div><b>Ngày đặt:</b> ${new Date(o.orderDate).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</div>` : ''}
          ${o.deliveryDate ? `<div><b>Ngày giao:</b> ${new Date(o.deliveryDate).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })}</div>` : ''}
          ${o.ordererName ? `<div><b>Người đặt:</b> ${escapeHtml(o.ordererName)}</div>` : ''}
          ${o.stationCode ? `<div><b>Tại trạm:</b> ${escapeHtml(o.stationCode)}</div>` : ''}
          ${o.supplierCode ? `<div><b>Mã NCC:</b> ${escapeHtml(o.supplierCode)}</div>` : ''}
          ${o.supplierTaxCode ? `<div><b>MST NCC:</b> ${escapeHtml(o.supplierTaxCode)}</div>` : ''}
          ${o.receivingLocationCode ? `<div><b>Mã nơi nhận:</b> ${escapeHtml(o.receivingLocationCode)}</div>` : ''}
          ${o.receivingLocationName ? `<div><b>Nơi nhận:</b> ${escapeHtml(o.receivingLocationName)}</div>` : ''}
          ${o.deliveryAddress ? `<div class="col-span-2"><b>Địa chỉ giao hàng:</b> ${escapeHtml(o.deliveryAddress)}</div>` : ''}
        </div>
      </div>` : '';
    const hasTotalsBreakdown = o.discountAmount || o.vatAmount || o.afterDiscountAmount || o.paymentTotalAmount;
    const totalsBlock = hasTotalsBreakdown ? `
      <div class="grid grid-cols-2 gap-2 text-xs bg-white p-2 rounded border mt-2">
        <div><b>Giá trị chiết khấu:</b> ${(o.discountAmount || 0).toLocaleString('vi-VN')} VNĐ</div>
        <div><b>Thành tiền sau CK:</b> ${(o.afterDiscountAmount || 0).toLocaleString('vi-VN')} VNĐ</div>
        <div><b>VAT:</b> ${(o.vatAmount || 0).toLocaleString('vi-VN')} VNĐ</div>
        <div><b>Tổng giá trị thanh toán:</b> ${(o.paymentTotalAmount || 0).toLocaleString('vi-VN')} VNĐ</div>
      </div>` : '';
    return `
      <div class="grid grid-cols-2 gap-2 text-xs">
        <div><b>Nhà cung cấp:</b> ${escapeHtml(o.supplier || 'N/A')}</div>
        <div><b>Tổng tiền (hạng mục):</b> ${(o.amount || 0).toLocaleString('vi-VN')} VNĐ</div>
        ${o.note ? `<div class="col-span-2"><b>Ghi chú:</b> ${escapeHtml(o.note)}</div>` : ''}
        ${o.fileUrl ? `<div class="col-span-2"><a href="#" data-op="viewOperationAttachment" data-kind="${kind}" data-id="${o.id}" class="text-blue-600 underline">📎 ${escapeHtml(o.fileName || 'Xem tệp đính kèm')}</a></div>` : ''}
      </div>
      ${totalsBlock}
      ${poBlock}
      <div class="border-t pt-2 mt-2">
        <div class="font-semibold mb-1 text-xs">Danh sách hạng mục đặt hàng:</div>
        <div class="overflow-x-auto"><table class="w-full border-collapse border text-xs bg-white">
          <thead><tr class="bg-gray-100 text-left"><th class="border p-1">STT</th><th class="border p-1">Tên hàng</th><th class="border p-1">Mã hàng</th><th class="border p-1">Mã vạch</th><th class="border p-1">ĐVT</th><th class="border p-1">SL đặt</th><th class="border p-1">SL nhận</th><th class="border p-1">Đơn giá</th><th class="border p-1">Thành tiền</th><th class="border p-1">Ghi chú</th></tr></thead>
          <tbody>${itemsRows}</tbody>
        </table></div>
      </div>`;
  }
  if (kind === 'operationStoreOpenings') {
    return `
      ${o.status === 'CANCELLED' ? `<div class="mb-2">${operationStageBadge('CANCELLED')}${o.cancelledByName ? ` <span class="text-gray-500">— huỷ bởi ${escapeHtml(o.cancelledByName)} lúc ${escapeHtml(o.cancelledAt || '')}</span>` : ''}</div>` : ''}
      <div class="grid grid-cols-2 gap-2 text-xs">
        <div><b>Địa điểm dự kiến:</b> ${escapeHtml(o.address || 'N/A')}</div>
        <div><b>Diện tích dự kiến:</b> ${(o.area || 0).toLocaleString('vi-VN')} m²</div>
        <div><b>Ngân Sách Phê Duyệt (Danh Mục Đầu Tư):</b> ${(o.approvedBudget !== undefined && o.approvedBudget !== null) ? `${Number(o.approvedBudget).toLocaleString('vi-VN')} VNĐ` : '(chưa nhập)'}</div>
        <div><b>Ngày dự kiến khai trương:</b> ${o.expectedOpenDate ? new Date(o.expectedOpenDate).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Chưa xác định'}</div>
        <div><b>Người phụ trách:</b> ${escapeHtml(o.personInChargeName || o.personInCharge || 'N/A')}</div>
        ${o.note ? `<div class="col-span-2"><b>Ghi chú:</b> ${escapeHtml(o.note)}</div>` : ''}
        ${o.fileUrl ? `<div class="col-span-2"><a href="#" data-op="viewOperationAttachment" data-kind="${kind}" data-id="${o.id}" class="text-blue-600 underline">📎 ${escapeHtml(o.fileName || 'Xem tệp đính kèm')}</a></div>` : ''}
      </div>`;
  }
  // A4 (11/2026, yêu cầu QA "có chức năng tải file đính kèm") — thêm nút "⬇️ Tải" cạnh "👁️ Xem" cho
  // tệp đính kèm CHÍNH (o.fileUrl, tệp đầu tiên trong attachments[] sau A1) + liệt kê riêng các tệp
  // CÒN LẠI trong attachments[] (idx >= 1) nếu có nhiều hơn 1 tệp. A2 (11/2026) — hiện rõ trạng thái Đã
  // hủy ngay đầu khối chi tiết nếu có (operationRecordStageStatus() đã tự trả 'CANCELLED', dùng lại badge
  // dùng chung thay vì tự vẽ màu riêng).
  const vrExtraAttachments = (o.attachments || []).slice(1);
  return `
    ${o.status === 'CANCELLED' ? `<div class="mb-2">${operationStageBadge('CANCELLED')}${o.cancelledByName ? ` <span class="text-gray-500">— huỷ bởi ${escapeHtml(o.cancelledByName)} lúc ${escapeHtml(o.cancelledAt || '')}</span>` : ''}</div>` : ''}
    <div class="grid grid-cols-2 gap-2 text-xs">
      <div><b>Nhà cung cấp/Đơn vị thi công:</b> ${escapeHtml(o.supplier || 'N/A')}</div>
      <div><b>Ngân Sách Phê Duyệt (Danh Mục Đầu Tư):</b> ${(o.approvedBudget !== undefined && o.approvedBudget !== null) ? `${Number(o.approvedBudget).toLocaleString('vi-VN')} VNĐ` : '(chưa nhập)'}</div>
      <div><b>Người phụ trách:</b> ${escapeHtml(o.personInChargeName || o.personInCharge || 'N/A')}</div>
      <div class="col-span-2"><b>Mô tả hiện trạng &amp; lý do:</b> <p class="bg-white p-2 rounded border mt-1">${escapeHtml(o.description || '')}</p></div>
      ${o.fileUrl ? `<div class="col-span-2 flex items-center gap-2"><a href="#" data-op="viewOperationAttachment" data-kind="${kind}" data-id="${o.id}" class="text-blue-600 underline">📎 ${escapeHtml(o.fileName || 'Xem tệp đính kèm')}</a><a href="${attachmentDownloadUrl(o.fileUrl, null, o.fileName, o.code)}" download="${escapeHtml(o.fileName || '')}" class="text-emerald-700 underline">⬇️ Tải</a></div>` : ''}
      ${vrExtraAttachments.length ? `<div class="col-span-2 space-y-1">${vrExtraAttachments.map((a, i) => `<div class="flex items-center gap-2"><a href="#" data-op="viewVrAttachment" data-arg0="${o.id}" data-arg1="${i + 1}" class="text-blue-600 underline">📎 ${escapeHtml(a.fileName || 'Tệp đính kèm')}</a><a href="${attachmentDownloadUrl(a.fileUrl, null, a.fileName, o.code)}" download="${escapeHtml(a.fileName || '')}" class="text-emerald-700 underline">⬇️ Tải</a></div>`).join('')}</div>` : ''}
    </div>`;
}
function viewVrAttachment(id, attIdx) {
  const o = DB.operationRepairs.find(x => x.id === id);
  const a = o && o.attachments && o.attachments[attIdx];
  if (!a) return;
  openFileProtectedView({ title: `${a.fileName || 'Tệp đính kèm'}${o.code ? ` (${o.code})` : ''}`, docCode: o.code, fileSrc: a.fileUrl, fileType: a.fileType, fileName: a.fileName });
}

// --- "🖨️ Xem/Tải Phiếu Phê Duyệt" (Đặt Hàng NCC — Siêu Thị + HO, 1 collection chung operationOrders,
// tách nhau qua item.orderLocationType) — yêu cầu người dùng (10/2026): "cần in cái phiếu mà có chân ký
// ở cái đơn hàng ấy, và làm cái format khi in ký nó phải đẹp như... đăng ký xe ấy. Cân đối đẹp." — ghép
// vào ĐÚNG khung dùng chung buildApprovalSlipShellHTML()/APPROVAL_SLIP_CSS/buildApprovalSignatureColumnHTML()
// (core.js) như Đăng Ký Xe/Văn Bản Trình/VPP-Văn Phòng, KHÔNG tự vẽ CSS riêng. Chỉ operationOrders có
// phiếu này (operationStoreOpenings/operationRepairs KHÔNG qua phê duyệt nữa — Mục H — nên không có
// "Phiếu Phê Duyệt" đúng nghĩa; estimateItems của 2 luồng đó cũng không thuộc phạm vi đợt này).

// isOperationOrderPostApproval: status KHÔNG dừng ở 'APPROVED' sau khi duyệt bước cuối — applyWorkflowAction()
// (lib/workflowEngine.js) tự chuyển NGAY thành 'AWAITING_RECEIPT' + approvedAt riêng cho operationOrders
// (chờ Nhập Hàng), rồi tiếp tục sang 'RECEIVED'/'RECEIPT_CANCELLED' qua luồng Nhập/Hủy riêng (KHÔNG qua
// applyWorkflowAction() nữa) — xem receiveOperationOrderGoods()/cancelOperationOrderReceipt()
// (lib/recordActions.js). 'APPROVED' chỉ còn ở hồ sơ CŨ trước đợt migrate 1 lần
// (migrateApprovedOperationOrdersToAwaitingReceipt(), seedDefaults.js) — giữ lại để không chặn nhầm.
function isOperationOrderPostApproval(o) {
  return o.status === 'APPROVED' || o.status === 'AWAITING_RECEIPT' || o.status === 'RECEIVED' || o.status === 'RECEIPT_CANCELLED';
}

// canAccessOperationOrderApprovalSlip: mirror ĐÚNG canView() của renderOperationOrderReportTab()/
// renderOperationList() (dòng ~1269/~3542) — admin, người tạo đơn, hoặc người có vai trò duyệt (đã/đang
// duyệt theo đúng quy trình MỨC+Siêu Thị/HO của hồ sơ này qua isApproverForDeptWorkflow()).
function canAccessOperationOrderApprovalSlip(user, o) {
  if (!user || !o) return false;
  if (user.perms?.admin) return true;
  if (o.creator === user.username) return true;
  return isApproverForDeptWorkflow(resolveOperationOrderWorkflowConfigForItemClient(o), user.username, operationOrderStoreApproverFilterFor(o));
}

function buildOperationOrderApprovalSlipHTML(o) {
  const wfConfig = resolveOperationOrderWorkflowConfigForItemClient(o) || { workflowId: 'WF_1STEP' };
  const wf = DB.workflows.find(w => w.id === wfConfig.workflowId) || { steps: [{ order: 1, name: 'Duyệt' }] };
  const signatureColumnsHTML = wf.steps.map(step => buildApprovalSignatureColumnHTML(step, o.history)).join('');

  const itemsRows = (o.items || []).map((it, idx) => `
    <tr>
      <td class="as-items-center">${idx + 1}</td>
      <td>${escapeHtml(it.name)}</td>
      <td class="as-items-center">${escapeHtml(it.productCode || '')}</td>
      <td class="as-items-center">${escapeHtml(it.unit || '')}</td>
      <td class="as-items-right">${it.qty}</td>
      <td class="as-items-right">${(it.unitPrice || 0).toLocaleString('vi-VN')}</td>
      <td class="as-items-right">${(it.amount || 0).toLocaleString('vi-VN')}</td>
    </tr>`).join('');

  // Khối "Thông tin từ phiếu đặt hàng NCC" — y hệt điều kiện hiện của buildOperationDetailsHTML() ở
  // trên (đợt "Đọc PDF Đơn Hàng tự động điền form"), chỉ hiện khi có ít nhất 1 field trong nhóm này.
  const poFieldsPresent = [o.poNumber, o.orderDate, o.deliveryDate, o.ordererName, o.receivingLocationName, o.deliveryAddress].some(v => v);
  const poBlock = poFieldsPresent ? `
    <div class="as-section-title">Thông Tin Từ Phiếu Đặt Hàng NCC</div>
    <table class="as-field-table">
      ${o.poNumber ? `<tr><td class="as-label">Số đơn (NCC):</td><td>${escapeHtml(o.poNumber)}</td></tr>` : ''}
      ${o.orderDate ? `<tr><td class="as-label">Ngày đặt:</td><td>${escapeHtml(new Date(o.orderDate).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }))}</td></tr>` : ''}
      ${o.deliveryDate ? `<tr><td class="as-label">Ngày giao:</td><td>${escapeHtml(new Date(o.deliveryDate).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }))}</td></tr>` : ''}
      ${o.ordererName ? `<tr><td class="as-label">Người đặt:</td><td>${escapeHtml(o.ordererName)}</td></tr>` : ''}
      ${o.receivingLocationName ? `<tr><td class="as-label">Nơi nhận:</td><td>${escapeHtml(o.receivingLocationName)}</td></tr>` : ''}
      ${o.deliveryAddress ? `<tr><td class="as-label">Địa chỉ giao hàng:</td><td>${escapeHtml(o.deliveryAddress)}</td></tr>` : ''}
    </table>` : '';

  const hasTotalsBreakdown = o.discountAmount || o.vatAmount || o.afterDiscountAmount || o.paymentTotalAmount;
  const totalsBlock = hasTotalsBreakdown ? `
    <table class="as-field-table">
      <tr><td class="as-label">Giá trị chiết khấu:</td><td>${(o.discountAmount || 0).toLocaleString('vi-VN')} VNĐ</td></tr>
      <tr><td class="as-label">Thành tiền sau CK:</td><td>${(o.afterDiscountAmount || 0).toLocaleString('vi-VN')} VNĐ</td></tr>
      <tr><td class="as-label">VAT:</td><td>${(o.vatAmount || 0).toLocaleString('vi-VN')} VNĐ</td></tr>
      <tr><td class="as-label">Tổng giá trị thanh toán:</td><td>${(o.paymentTotalAmount || 0).toLocaleString('vi-VN')} VNĐ</td></tr>
    </table>` : '';

  // Khối "Nhập Hàng" riêng cho RECEIVED/RECEIPT_CANCELLED — ĐÃ BỎ (11/2026, luồng Nhập/Hủy Hàng tắt
  // hẳn, không còn trạng thái riêng nào để ghi chú ở đây nữa, xem operationStatusBadge() ở trên).

  const bodyHTML = `
    <table class="as-field-table">
      <tr><td class="as-label">Đơn hàng:</td><td>${escapeHtml(o.title || '')}</td></tr>
      <tr><td class="as-label">Phòng ban:</td><td>${escapeHtml(o.dept || '')}</td></tr>
      <tr><td class="as-label">Loại đơn hàng:</td><td>${escapeHtml(o.orderLocationType === 'STORE' ? 'Đặt Hàng Tại Siêu Thị' : 'Đặt Hàng Tại HO')}</td></tr>
      <tr><td class="as-label">Nhà cung cấp:</td><td>${escapeHtml(o.supplier || '')}</td></tr>
      <tr><td class="as-label">Tổng tiền (hạng mục):</td><td>${(o.amount || 0).toLocaleString('vi-VN')} VNĐ</td></tr>
      ${o.note ? `<tr><td class="as-label">Ghi chú:</td><td>${escapeHtml(o.note)}</td></tr>` : ''}
    </table>
    ${totalsBlock}
    ${poBlock}
    <div class="as-section-title">Danh Sách Hạng Mục Đặt Hàng</div>
    <table class="as-items-table">
      <thead><tr><th>STT</th><th>Tên hàng</th><th>Mã hàng</th><th>ĐVT</th><th>SL</th><th>Đơn giá</th><th>Thành tiền</th></tr></thead>
      <tbody>${itemsRows}</tbody>
    </table>
  `;

  return buildApprovalSlipShellHTML({
    formCode: 'Đặt Hàng NCC',
    title: 'Phiếu Phê Duyệt Đặt Hàng NCC',
    approvedNote: `✅ Đã phê duyệt hoàn tất trên Hệ thống Văn phòng điện tử — Mã phiếu: ${escapeHtml(o.code)}`,
    bodyHTML,
    requesterRoleLabel: 'Người tạo đơn',
    requesterName: o.creatorName,
    requesterUsername: o.creator,
    requesterTime: `Tạo lúc: ${escapeHtml(o.createdAt || '')}`,
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập và phê duyệt điện tử trên Hệ thống Văn phòng điện tử (VPĐT) — không cần chữ ký tay/con dấu bản cứng. Thông tin phê duyệt có thể tra cứu lại trên hệ thống.'
  });
}

function viewOperationOrderApprovalSlip(id) {
  const o = DB.operationOrders.find(item => item.id === id);
  if (!o) return;
  if (!isOperationOrderPostApproval(o)) return alert('Chỉ xem được Phiếu Phê Duyệt sau khi đơn hàng đã được phê duyệt hoàn tất.');
  if (!canAccessOperationOrderApprovalSlip(currentUser, o)) return alert('⛔ Bạn không có quyền xem Phiếu Phê Duyệt của đơn hàng này (chỉ người tạo đơn, người duyệt hoặc admin).');

  document.getElementById('viewModalTitle').innerText = `🖨️ Phiếu Phê Duyệt Đặt Hàng NCC (${o.code})`;
  document.getElementById('viewModalSub').innerText = `Phòng ban: ${o.dept} | Người tạo: ${o.creatorName}`;
  document.getElementById('viewModalFooterInfo').innerText = 'Trạng thái: Đã phê duyệt hoàn tất';

  document.getElementById('viewModalContent').innerHTML = buildOperationOrderApprovalSlipHTML(o);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

function downloadOperationOrderApprovalSlip(id) {
  const o = DB.operationOrders.find(item => item.id === id);
  if (!o) return;
  if (!isOperationOrderPostApproval(o)) return alert('Chỉ tải được Phiếu Phê Duyệt sau khi đơn hàng đã được phê duyệt hoàn tất.');
  if (!canAccessOperationOrderApprovalSlip(currentUser, o)) return alert('⛔ Bạn không có quyền tải Phiếu Phê Duyệt của đơn hàng này (chỉ người tạo đơn, người duyệt hoặc admin).');

  const fullHtml = standaloneHtmlRestoreStyles(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Phiếu Phê Duyệt Đặt Hàng NCC - ${escapeHtml(o.code)}</title><style>${APPROVAL_SLIP_CSS}</style></head><body>${buildOperationOrderApprovalSlipHTML(o)}</body></html>`);
  const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `PhieuPheDuyet_${o.code}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

function viewOperationAttachment(kind, id) {
  const meta = OPERATION_KIND_META[kind];
  const o = meta.list().find(x => x.id === id);
  if (!o || !o.fileUrl) return;
  openFileProtectedView({
    title: `📎 Tệp Đính Kèm — ${meta.titleField(o)} (${o.code})`,
    sub: `${meta.subLabel} | Phòng ban: ${o.dept} | Người tạo: ${o.creatorName}`,
    footerInfo: '',
    docCode: o.code,
    fileSrc: o.fileUrl, fileType: o.fileType, fileName: o.fileName
  });
}

// Tệp đính kèm "danh mục lớn" của Danh Mục Đầu Tư (estimateItems[idx].attachments[]) — 3 hàm dùng chung
// cho CẢ toàn quyền hồ sơ lẫn người chỉ phụ trách 1 phần (editable đã tự giới hạn đúng phạm vi ở
// renderOperationEstimateItemRow()). Thao tác CHỈ trên bộ nhớ operationEstimateItems đang sửa — lưu thật
// vẫn phải bấm "💾 Lưu Danh Mục Đầu Tư" như mọi field khác của dòng (xem submitOperationEstimateForApproval()).
// Multi-file thật (đợt sửa theo yêu cầu người dùng, 9/2026) — input đã có thuộc tính "multiple"
// (renderOperationEstimateItemRow()), chọn NHIỀU file 1 lần thay vì phải lặp lại "+ Thêm tệp" cho từng
// file — tải TUẦN TỰ (không Promise.all, tránh cùng lúc nhiều request lớn) và gộp báo lỗi/bỏ qua sau khi
// xong CẢ đợt, mirror đúng khuôn handleOperationOrderMultiFilePdfUpload() (tạo hàng loạt đơn hàng từ
// nhiều PDF) — 1 file lỗi/vượt hạn mức KHÔNG chặn các file còn lại. Cap 10 tệp/danh mục lớn giữ nguyên
// (khớp sanitizeOperationEstimateAttachments(), lib/recordActions.js — server luôn cắt về đúng 10 dù
// client có lỡ gửi thừa) — kiểm tra trước ở đây để không tốn công tải lên rồi bị cắt bỏ.
async function onOperationEstimateAttachmentFileChange(inputEl, idx) {
  const files = Array.from(inputEl.files || []);
  inputEl.value = '';
  if (!files.length) return;
  // Chống double-submit: 1 dòng chỉ chạy 1 lượt tải hàng loạt tại 1 thời điểm.
  if (operationEstimateAttachmentUploadingIdx.has(idx)) {
    return alert('⏳ Đang tải tệp cho danh mục này, vui lòng đợi tải xong rồi thử lại.');
  }
  const it = operationEstimateItems[idx];
  if (!it) return;
  it.attachments = it.attachments || [];
  const remaining = 10 - it.attachments.length;
  if (remaining <= 0) {
    return alert('⛔ Danh mục này đã đủ tối đa 10 tệp đính kèm — xoá bớt tệp cũ trước khi thêm mới.');
  }
  const toUpload = files.slice(0, remaining);
  const overflowCount = files.length - toUpload.length;

  operationEstimateAttachmentUploadingIdx.add(idx);
  const failed = [];
  try {
    for (const file of toUpload) {
      try {
        const data = await uploadFileToServer(file, 'operationEstimate');
        it.attachments.push({
          fileUrl: data.fileUrl, fileName: data.fileName || file.name, fileType: data.fileType || file.type,
          uploadedByName: currentUser?.name || '', uploadedAt: new Date().toISOString()
        });
      } catch (err) {
        failed.push(`${file.name}: ${err.message}`);
      }
    }
  } finally {
    operationEstimateAttachmentUploadingIdx.delete(idx);
  }
  renderOperationEstimateItemsTable(true);

  const notices = [];
  if (failed.length) notices.push(`⛔ ${failed.length} tệp tải lỗi:\n${failed.join('\n')}`);
  if (overflowCount > 0) notices.push(`⚠️ Bỏ qua ${overflowCount} tệp — danh mục chỉ nhận tối đa 10 tệp đính kèm.`);
  if (notices.length) alert(notices.join('\n\n'));
}
function removeOperationEstimateAttachment(idx, attIdx) {
  const it = operationEstimateItems[idx];
  if (!it || !Array.isArray(it.attachments)) return;
  it.attachments.splice(attIdx, 1);
  renderOperationEstimateItemsTable(true);
}
function viewOperationEstimateAttachment(idx, attIdx) {
  const it = operationEstimateItems[idx];
  const att = it && it.attachments && it.attachments[attIdx];
  if (!att) return;
  // Mã hồ sơ CHA (currentEstimateKind/currentEstimateRecordId — set bởi openOperationEstimateModal()
  // đang mở modal này) — dòng danh mục lớn/nhỏ (operationEstimateItems[idx]) tự nó không có mã riêng.
  const parentRecord = (OPERATION_KIND_META[currentEstimateKind] || {}).list?.().find(x => x.id === currentEstimateRecordId);
  openFileProtectedView({
    title: `📎 Tệp Đính Kèm — ${it.content}`,
    sub: '', footerInfo: '',
    docCode: parentRecord?.code,
    fileSrc: att.fileUrl, fileType: att.fileType, fileName: att.fileName
  });
}

function openOperationProcessModal(kind, id) {
  currentProcessingOperationKind = kind;
  currentProcessingOperationId = id;
  const meta = OPERATION_KIND_META[kind];
  const o = meta.list().find(x => x.id === id);
  if (!o) return;

  document.getElementById('operationProcessModalTitle').innerText = `${meta.subLabel}: ${meta.titleField(o)} (${o.code})`;
  document.getElementById('operationProcessModalSub').innerText = `Phòng ban: ${o.dept} | Người tạo: ${o.creatorName}`;
  document.getElementById('operationProcessModalDetails').innerHTML = buildOperationDetailsHTML(kind, o);

  const wfConfig = meta.resolveWfConfigForItem(o) || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
  const wf = DB.workflows.find(w => w.id === wfConfig.workflowId) || { steps: [] };
  // Quy trình phê duyệt đầy đủ (10/2026, yêu cầu người dùng: "muốn xem ai đã phê duyệt và ai chưa phê
  // duyệt") — buildWorkflowStepsStatusHTML() (core.js), bổ sung CHO (không thay thế) historyHTML phía
  // dưới vốn chỉ liệt kê các lượt đã xử lý theo trình tự thời gian (kể cả hành động không phải Duyệt/Từ
  // chối như RECEIVED/CANCELLED...).
  const wfStepsStatusHTML = buildWorkflowStepsStatusHTML(wfConfig, o.history, o.currentStep, o.status);

  const historyHTML = (o.history || []).map(h => `
    <div class="bg-white p-2 rounded border text-xs space-y-1">
      <div class="flex justify-between font-bold text-gray-700">
        <span>${escapeHtml(h.approver)} (${escapeHtml(h.username)})</span>
        <span class="text-gray-400 font-normal">${escapeHtml(h.time)}</span>
      </div>
      <div class="text-gray-600">Hành động: <span class="font-bold text-blue-600">${escapeHtml(h.action)}</span>${h.step ? ` — Bước ${h.step}` : ''}</div>
      ${h.comment ? `<div class="text-gray-800 bg-amber-50 p-1.5 rounded border italic">"${escapeHtml(h.comment)}"</div>` : ''}
    </div>
  `).join('');
  document.getElementById('operationProcessModalHistory').innerHTML = wfStepsStatusHTML + (historyHTML || '<div class="text-gray-400 italic">Chưa có lịch sử xử lý.</div>');

  const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, o.currentStep, operationOrderStoreApproverFilterFor(o));
  const canApprove = (o.status === 'PENDING') && canApproveStep(currentUser, currentStepApprovers, o.history, o.currentStep);
  const controls = document.getElementById('operationProcessModalControls');
  if (canApprove) {
    const stepActionLabel = resolveStepActionLabel(wf, o.currentStep);
    controls.innerHTML = `
      <div class="space-y-2">
        <textarea id="txtOperationProcessComment" rows="2" class="w-full border p-2 rounded text-xs" placeholder="Ghi chú (bắt buộc khi Từ chối/Yêu cầu bổ sung)"></textarea>
        <div class="flex justify-end gap-2">
          <button data-op="confirmProcessOperation" data-action="REJECT" class="bg-red-600 text-white px-4 py-1.5 rounded font-bold hover:bg-red-700 text-xs">❌ Từ Chối</button>
          <button data-op="confirmProcessOperation" data-action="REQUEST_CHANGES" class="bg-amber-500 text-white px-4 py-1.5 rounded font-bold hover:bg-amber-600 text-xs">🔄 Yêu Cầu Bổ Sung</button>
          <button data-op="confirmProcessOperation" data-action="APPROVE" class="bg-green-600 text-white px-5 py-1.5 rounded font-bold hover:bg-green-700 text-xs">✅ ${escapeHtml(stepActionLabel)}</button>
        </div>
      </div>
    `;
  } else {
    controls.innerHTML = `<span class="text-gray-500 italic text-xs">Bạn chỉ có quyền xem thông tin hồ sơ này.</span>`;
  }

  // "🖨️ Xem/Tải Phiếu Phê Duyệt" trong modal chi tiết — THÊM VÀO (không thay thế) khối controls ở trên,
  // ở cả 2 nhánh canApprove/view-only, CHỈ operationOrders đã phê duyệt hoàn tất và đúng người xem.
  if (kind === 'operationOrders' && isOperationOrderPostApproval(o) && canAccessOperationOrderApprovalSlip(currentUser, o)) {
    controls.innerHTML += `
      <div class="flex justify-end gap-2 mt-2 pt-2 border-t">
        <button data-op="viewOperationOrderApprovalSlip" data-arg0="${o.id}" class="bg-sky-600 text-white px-3 py-1.5 rounded font-bold hover:bg-sky-700 text-xs">👁️ Xem Phiếu Phê Duyệt</button>
        <button data-op="downloadOperationOrderApprovalSlip" data-arg0="${o.id}" class="bg-sky-100 text-sky-800 border border-sky-600 px-3 py-1.5 rounded font-bold hover:bg-sky-200 text-xs">⬇️ Tải Phiếu Phê Duyệt</button>
      </div>
    `;
  }

  // A2/A3 (11/2026, yêu cầu QA "có chức năng xóa/hủy Đề xuất"/"có chức năng sửa Đề xuất") — CHỈ
  // operationRepairs, CHỈ người toàn quyền quản lý hồ sơ này (canManageOperationRecordClient, cùng gate
  // dùng cho Danh Mục Đầu Tư/Quản Lý Công Việc), CHỈ khi hồ sơ chưa hủy.
  if (kind === 'operationRepairs' && o.status !== 'CANCELLED' && canManageOperationRecordClient(currentUser, kind, o)) {
    controls.innerHTML += `
      <div class="flex justify-end gap-2 mt-2 pt-2 border-t">
        <button data-op="openEditOperationRepairModal" data-arg0="${o.id}" class="bg-amber-600 text-white px-3 py-1.5 rounded font-bold hover:bg-amber-700 text-xs">✏️ Sửa Đề Xuất</button>
        <button data-op="cancelOperationRepairClient" data-arg0="${o.id}" class="bg-red-100 text-red-700 border border-red-600 px-3 py-1.5 rounded font-bold hover:bg-red-200 text-xs">🚫 Hủy Đề Xuất</button>
      </div>
    `;
  }

  // A2/A3 mirror cho "Mở Mới" siêu thị (11/2026, phản hồi người dùng — "với mở mới siêu thi tôi cũng
  // muốn có nút sửa và huỷ như sửa chữa") — cùng gate canManageOperationRecordClient() đã generic sẵn
  // theo kind, chỉ khác tên hàm mở modal/hủy riêng cho operationStoreOpenings.
  if (kind === 'operationStoreOpenings' && o.status !== 'CANCELLED' && canManageOperationRecordClient(currentUser, kind, o)) {
    controls.innerHTML += `
      <div class="flex justify-end gap-2 mt-2 pt-2 border-t">
        <button data-op="openEditOperationStoreOpeningModal" data-arg0="${o.id}" class="bg-amber-600 text-white px-3 py-1.5 rounded font-bold hover:bg-amber-700 text-xs">✏️ Sửa Đề Xuất</button>
        <button data-op="cancelOperationStoreOpeningClient" data-arg0="${o.id}" class="bg-red-100 text-red-700 border border-red-600 px-3 py-1.5 rounded font-bold hover:bg-red-200 text-xs">🚫 Hủy Đề Xuất</button>
      </div>
    `;
  }

  document.getElementById('operationProcessModal').classList.remove('hidden');
}
function closeOperationProcessModal() {
  document.getElementById('operationProcessModal').classList.add('hidden');
  currentProcessingOperationKind = null;
  currentProcessingOperationId = null;
}
function confirmProcessOperation(actionType) {
  const comment = document.getElementById('txtOperationProcessComment').value.trim();
  if ((actionType === 'REJECT' || actionType === 'REQUEST_CHANGES') && !comment) {
    return alert(actionType === 'REJECT' ? 'Vui lòng nhập lý do từ chối!' : 'Vui lòng nhập lý do cần bổ sung!');
  }
  const itemForLabel = currentProcessingOperationKind ? OPERATION_KIND_META[currentProcessingOperationKind].list().find(x => x.id === currentProcessingOperationId) : null;
  const wfConfigForLabel = itemForLabel ? (OPERATION_KIND_META[currentProcessingOperationKind].resolveWfConfigForItem(itemForLabel) || { workflowId: 'WF_1STEP' }) : {};
  const wfForLabel = DB.workflows.find(w => w.id === wfConfigForLabel.workflowId) || { steps: [] };
  const approveLabel = itemForLabel ? resolveStepActionLabel(wfForLabel, itemForLabel.currentStep) : 'Phê Duyệt';
  const titleMap = { APPROVE: `✅ Xác Nhận ${approveLabel}`, REJECT: '❌ Xác Nhận Từ Chối', REQUEST_CHANGES: '🔄 Xác Nhận Yêu Cầu Bổ Sung' };
  const labelMap = { APPROVE: approveLabel, REJECT: 'Từ Chối', REQUEST_CHANGES: 'Yêu Cầu Bổ Sung' };
  // escapeHtml(approveLabel) — actionLabel admin tự gõ, bodyHTML gán qua .innerHTML (showConfirmModal()).
  const actionTextMap = { APPROVE: escapeHtml(approveLabel.toLowerCase()), REJECT: 'từ chối', REQUEST_CHANGES: 'yêu cầu bổ sung (đưa hồ sơ về nháp để người tạo sửa lại)' };
  showConfirmModal({
    title: titleMap[actionType],
    bodyHTML: `<p>Bạn có chắc chắn muốn <b>${actionTextMap[actionType]}</b> hồ sơ này?</p>${comment ? `<p class="mt-2 italic text-gray-600">Ghi chú: "${escapeHtml(comment)}"</p>` : ''}`,
    confirmLabel: labelMap[actionType],
    onConfirm: () => actionType === 'APPROVE' ? withApprovalAuth(() => processOperation(actionType)) : processOperation(actionType)
  });
}
async function processOperation(actionType) {
  if (!currentProcessingOperationKind || !currentProcessingOperationId) return;
  const kind = currentProcessingOperationKind;
  const meta = OPERATION_KIND_META[kind];
  const arr = meta.list();
  const item = arr.find(x => x.id === currentProcessingOperationId);
  if (!item) return;
  const comment = document.getElementById('txtOperationProcessComment').value.trim();
  const actionUrlMap = { APPROVE: 'approve', REJECT: 'reject', REQUEST_CHANGES: 'request-changes' };

  let result;
  try {
    result = await callWorkflowAction(kind, item.id, actionUrlMap[actionType], { comment });
  } catch (e) { return alert('⛔ ' + e.message); }

  const updated = result.item;
  const idx = arr.findIndex(x => x.id === item.id);
  if (idx !== -1) arr[idx] = updated;

  let msg = '✅ Đã cập nhật trạng thái hồ sơ!';
  const transition = result.transition;
  if (transition.type === 'REQUEST_CHANGES') {
    notifyUsersByEmail(meta.logModule, 'NOTIFY_REQUEST_CHANGES', updated.code, [updated.creator],
      `[VPDT] ${meta.subLabel} ${updated.code} cần bổ sung/chỉnh sửa`,
      `${meta.subLabel} "${meta.titleField(updated)}" (${updated.code}) của bạn cần được sửa lại. Vui lòng vào mục Vận Hành để sửa và gửi lại.`,
      comment);
    msg = '✅ Đã yêu cầu bổ sung — hồ sơ đã chuyển về NHÁP để người tạo sửa lại!';
  } else if (transition.type === 'REJECTED') {
    notifyUsersByEmail(meta.logModule, 'NOTIFY_REJECTED', updated.code, [updated.creator],
      `[VPDT] ${meta.subLabel} ${updated.code} bị từ chối`,
      `${meta.subLabel} "${meta.titleField(updated)}" (${updated.code}) của bạn đã bị từ chối.`,
      comment);
    msg = '✅ Đã từ chối hồ sơ!';
  } else if (transition.type === 'ADVANCED') {
    msg = getStepAdvanceMessage(transition.stepApprovers);
    if (transition.nextApprovers.length) {
      notifyUsersByEmail(meta.logModule, 'NOTIFY_APPROVAL_NEEDED', updated.code, transition.nextApprovers,
        `[VPDT] ${meta.subLabel} ${updated.code} cần bạn phê duyệt`,
        buildApprovalNeededEmailBody({
          ticketType: meta.subLabel, ticketNumber: updated.code, summary: meta.titleField(updated),
          creatorName: updated.creatorName, creatorDept: updated.dept, createdAt: updated.createdAt,
          stepName: transition.nextStepName, previousStepNote: comment
        }));
    }
  } else if (transition.type === 'COMPLETED') {
    msg = `✅ Phê duyệt ${meta.subLabel.toLowerCase()} thành công!`;
    notifyUsersByEmail(meta.logModule, 'NOTIFY_APPROVED', updated.code, [updated.creator],
      `[VPDT] ${meta.subLabel} ${updated.code} đã được phê duyệt`,
      `${meta.subLabel} "${meta.titleField(updated)}" (${updated.code}) của bạn đã được phê duyệt hoàn tất.`,
      comment);
  } else if (transition.type === 'PARTIAL_APPROVE') {
    msg = '✅ Đã ghi nhận phê duyệt của bạn — đang chờ các đồng phê duyệt còn lại ở bước này.';
  }

  logSystemAction(meta.logModule, `PROCESS_${actionType}`, `Xử lý ${meta.subLabel.toLowerCase()} [${updated.code}]: ${actionType}`, 'SUCCESS', updated.code);
  showApprovalToast(msg);
  closeOperationProcessModal();
  renderOperationList(kind);
  refreshApprovalSurfaces();
}

// ==========================================
// VẬN HÀNH > "SIÊU THỊ" > DỰ TOÁN — estimateItems[]/estimateStatus nested TRÊN chính bản ghi
// operationStoreOpenings/operationRepairs (không phải collection riêng), quyền: toàn quyền quản lý hồ sơ.
// KHÔNG CÒN bước phê duyệt nào (chủ ứng dụng xác nhận Vận Hành > Siêu Thị không có phê duyệt, kể cả Dự
// toán) — bấm Lưu là hoàn tất ngay (submitOperationEstimate(), lib/recordActions.js, DRAFT -> APPROVED
// trực tiếp). resetOperationEstimateToDraft() vẫn giữ lại CHỈ để xử lý nốt hồ sơ CŨ còn kẹt REJECTED.
// ==========================================
// Overhaul quyền Vận Hành > Siêu Thị — mirror ĐÚNG lib/createValidation.js canManageOperationRecord():
// admin/operationRecordManageAll toàn quyền MỌI hồ sơ; operationStoreOpenCreate/operationRepairCreate
// (đúng theo kind — dùng thẳng OPERATION_KIND_META[kind].permCreate, KHỎI cần map lại lần 2) CHỈ toàn
// quyền trên hồ sơ CHÍNH mình tạo (sourceRecord.creator === user.username). 4 quyền tách riêng cũ
// (operationEstimateCreate/operationExecutionManage/operationAcceptanceManage/operationUseConfirm) đã
// RÚT GỌN — không còn hàm/gate riêng nào cho từng giai đoạn nữa, TẤT CẢ đi qua ĐÚNG 1 hàm này.
function canManageOperationRecordClient(user, kind, sourceRecord) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.operationRecordManageAll) return true;
  if (!sourceRecord || !user.username || sourceRecord.creator !== user.username) return false;
  const flag = OPERATION_KIND_META[kind]?.permCreate;
  return !!(flag && user.perms?.[flag]);
}
// Giữ tên cũ (ít điểm gọi cần sửa) — nay CẦN thêm kind/sourceRecord vì quyền không còn "phẳng" (không
// còn chỉ phụ thuộc 1 checkbox riêng của user, mà phụ thuộc CẢ creator của từng hồ sơ).
function canCreateOperationEstimateClient(user, kind, sourceRecord) { return canManageOperationRecordClient(user, kind, sourceRecord); }
// Mục "Người Phụ Trách danh mục lớn" — user có tên trong assignedToUsernames của bất kỳ danh mục LỚN
// (parentId rỗng) nào trong estimateItems[] -> được sửa ĐÚNG phạm vi (mirror lib/recordViewScope.js
// hasOwnEstimateCategoryInSource()). Không thay thế canCreateOperationEstimateClient() (toàn quyền hồ
// sơ) — dùng RIÊNG để mở rộng "editable" ở openOperationEstimateModal() cho đúng người chỉ phụ trách 1
// phần, không đụng các luật toàn quyền khác (canApprove/REJECTED reset...).
function canOwnEstimateCategoryClient(user, sourceRecord) {
  if (!user?.username) return false;
  return (sourceRecord?.estimateItems || []).some(it => it.parentId == null && Array.isArray(it.assignedToUsernames) && it.assignedToUsernames.includes(user.username));
}
function canEditOperationEstimateClient(user, kind, sourceRecord) {
  if (sourceRecord?.status === 'CANCELLED') return false;
  return canCreateOperationEstimateClient(user, kind, sourceRecord) || canOwnEstimateCategoryClient(user, sourceRecord);
}

function operationEstimateStatusBadge(o) {
  const status = o.estimateStatus || 'DRAFT';
  if (status === 'DRAFT') return `<span class="px-2 py-0.5 bg-gray-100 text-gray-700 rounded font-bold text-xs">📝 Chưa lập / Cần bổ sung</span>`;
  if (status === 'APPROVED') return `<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-bold text-xs">✅ Đã lưu</span>`;
  if (status === 'REJECTED') return `<span class="px-2 py-0.5 bg-red-100 text-red-800 rounded font-bold text-xs">❌ Từ chối</span>`;
  return `<span class="px-2 py-0.5 bg-cyan-100 text-cyan-800 rounded font-bold text-xs">⏳ Đang duyệt — Bước ${o.estimateCurrentStep || 1}</span>`;
}

function renderOperationEstimateList() {
  const tbody = document.getElementById('operationEstimateTableBody');
  if (!tbody) return;
  const rows = [
    ...(DB.operationStoreOpenings || []).map(o => ({ kind: 'operationStoreOpenings', item: o })),
    ...(DB.operationRepairs || []).map(o => ({ kind: 'operationRepairs', item: o }))
  ];
  // Mới nhất lên đầu (10/2026) — bọc trong {kind, item} nên không dùng thẳng sortByCreatedAtDesc() (chỉ
  // đọc field cấp 1), so sánh trực tiếp o.item.createdAt/id cùng quy ước tie-break.
  // LỖI ĐÃ VÁ (10/2026, phản hồi người dùng — sort không có tác dụng gì): createdAt là chuỗi nowVN()
  // ("hh:mm:ss dd/mm/yyyy"), new Date(chuỗi này) luôn ra Invalid Date (NaN) — phải parseVNDateTime()
  // trước, chỉ rơi về new Date() khi đó thật sự là chuỗi ISO (mirror sortByCreatedAtDesc() ở core.js).
  rows.sort((a, b) => {
    const ta = a.item?.createdAt ? ((parseVNDateTime(a.item.createdAt) || new Date(a.item.createdAt)).getTime() || 0) : 0;
    const tb = b.item?.createdAt ? ((parseVNDateTime(b.item.createdAt) || new Date(b.item.createdAt)).getTime() || 0) : 0;
    return (tb - ta) || ((Number(b.item?.id) || 0) - (Number(a.item?.id) || 0));
  });
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="text-center p-6 text-gray-500 italic">Chưa có hồ sơ Mở mới/Sửa chữa nào.</td></tr>`;
    return;
  }
  // Ngân sách phê duyệt = field RIÊNG approvedBudget, nhập ngay lúc lập hồ sơ (đợt sửa theo phản hồi
  // người dùng — TRƯỚC ĐÂY lấy nhầm estimatedBudget/amount, 2 field đó mang ý nghĩa KHÁC, xem chú thích
  // đầy đủ ở lib/createValidation.js extraValidate). Hồ sơ CŨ trước bản vá này KHÔNG có approvedBudget
  // (undefined/null) — hiển thị "(chưa nhập)" thay vì 0/NaN, "Ngân sách còn lại" cũng để "—" luôn (không
  // suy ra được, KHÔNG backfill ngược từ estimatedBudget/amount).
  tbody.innerHTML = rows.map(({ kind, item: o }) => {
    const meta = OPERATION_KIND_META[kind];
    const kindLabel = kind === 'operationStoreOpenings' ? 'Mở mới' : 'Sửa chữa';
    const hasApprovedBudget = o.approvedBudget !== undefined && o.approvedBudget !== null;
    const approvedBudget = hasApprovedBudget ? Number(o.approvedBudget) || 0 : null;
    const total = o.estimateTotalAmount || 0;
    const remaining = hasApprovedBudget ? approvedBudget - total : null;
    return `<tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-cyan-800">${escapeHtml(o.code)}</td>
      <td class="border p-2">${kindLabel}</td>
      <td class="border p-2">${escapeHtml(meta.titleField(o))}</td>
      <td class="border p-2">${escapeHtml(o.dept)}</td>
      <td class="border p-2 font-semibold">${hasApprovedBudget ? `${approvedBudget.toLocaleString('vi-VN')} VNĐ` : '<span class="text-gray-400 italic">(chưa nhập)</span>'}</td>
      <td class="border p-2 font-bold text-rose-600">${total.toLocaleString('vi-VN')} VNĐ</td>
      <td class="border p-2 font-bold ${hasApprovedBudget ? (remaining < 0 ? 'text-red-600' : 'text-emerald-700') : 'text-gray-400 italic'}">${hasApprovedBudget ? `${remaining.toLocaleString('vi-VN')} VNĐ` : '—'}</td>
      <td class="border p-2">${operationEstimateStatusBadge(o)}</td>
      <td class="border p-2 text-center"><button data-op="openOperationEstimateModal" data-kind="${kind}" data-id="${o.id}" class="px-2.5 py-1 bg-cyan-600 text-white rounded text-xs hover:opacity-90 font-bold">📁 Xem / Lập Danh Mục Đầu Tư</button></td>
    </tr>`;
  }).join('');
}

// --- Bảng hạng mục "Danh mục đầu tư" biên tập được (copy khuôn operationOrderItems). Cấu trúc MỚI
// (Mục F) {content, description, amount, note} — bỏ ĐVT/Số lượng/Đơn giá, "Chi Phí" nhập trực tiếp
// thay vì tự tính qty×unitPrice.
// Mục "Danh mục đầu tư 2 cấp" — thêm `parentId` (mirror lib/recordActions.js submitOperationEstimate()):
// rỗng/null = "danh mục lớn" (gốc); = id 1 danh mục lớn khác trong CÙNG mảng = "danh mục con" của nó.
// CHỈ 2 CẤP — UI chỉ cho chọn danh mục LỚN làm cha (xem populateEstimateNewItemParentSelect()), server
// vẫn tự chặn lại lần nữa (không tin riêng UI). Mỗi dòng LUÔN có `id` ngay từ lúc thêm (kể cả dòng mới,
// tạm dùng số ÂM — xem nextEstimateTempId()) để dòng con thêm SAU vẫn tham chiếu đúng dòng cha mới thêm
// TRƯỚC đó dù cả 2 đều chưa lưu — server đối chiếu lại đúng id thật qua idMap lúc lưu (KHÔNG liên quan gì
// đến id cây Công việc, xem chú thích quyết định thiết kế ở routes/records.js). ---
let operationEstimateItems = [];
let currentEstimateKind = null;
let currentEstimateRecordId = null;
// true = currentUser đang mở modal với "toàn quyền quản lý hồ sơ" (canCreateOperationEstimateClient) —
// false = đang mở với phạm vi hẹp hơn (chỉ phụ trách 1/nhiều danh mục lớn cụ thể, canOwnEstimateCategoryClient)
// hoặc chỉ xem. Đặt lại mỗi lần openOperationEstimateModal(), đọc ở renderOperationEstimateItemRow() để
// quyết định hiện ô chọn "Người Phụ Trách" dạng sửa được (multi-select) hay chỉ đọc (badge tên).
let estimateIsFullManager = false;
// Chống double-submit khi đang tải hàng loạt tệp đính kèm (đợt "multi-file thật" — chọn nhiều file 1
// lần thay vì lặp lại từng file) — Set các idx (chỉ số dòng trong operationEstimateItems) đang có 1 lượt
// tải chạy dở, chặn bấm chọn file mới cho ĐÚNG dòng đó cho tới khi lượt trước xong (cùng khuôn "chặn
// double-submit khi đang upload" đã áp dụng nơi khác, xem CLAUDE.md/task #131).
const operationEstimateAttachmentUploadingIdx = new Set();
let currentEstimateBudget = 0;
// null = hồ sơ CŨ chưa có approvedBudget (xem openOperationEstimateModal()) — recalcOperationEstimateItemsTotal()
// hiện "(chưa nhập)" thay vì 0/NaN cho trường hợp này.
let currentEstimateBudgetMissing = false;
// Bộ đếm id TẠM (số âm, không đụng id thật luôn dương do genId() ở server sinh) — chỉ cần DUY NHẤT
// trong phạm vi 1 lần mở modal/1 lần lưu, reset lại mỗi lần openOperationEstimateModal() cho gọn.
let estimateTempIdCounter = -1;
function nextEstimateTempId() { return estimateTempIdCounter--; }

function addOperationEstimateItemRow(parentId) {
  operationEstimateItems.push({ id: nextEstimateTempId(), content: '', description: '', amount: 0, note: '', parentId: parentId || null, attachments: [] });
  renderOperationEstimateItemsTable(true);
}
// "Thêm Danh Mục Con" — phản hồi người dùng (lần 3): mirror ĐÚNG nút "➕ Con" của cây Công việc Thực hiện
// ("để xuất tạo danh mục con giống như thực hiện đang làm cho dễ dàng") — bấm ngay trên dòng CHA muốn
// thêm con, tạo thẳng 1 dòng con NGAY DƯỚI nó, không cần qua dropdown "Dòng mới thêm..." riêng (dễ bỏ
// sót/không rõ đang chọn cho dòng nào) hay đợi gõ xong rồi mới đổi cột "Cha" của chính dòng đó (2 cơ chế
// cũ vẫn giữ nguyên, không xoá — đây chỉ thêm 1 lối đi trực quan hơn làm mặc định).
function addOperationEstimateChildRow(parentIdx) {
  const parent = operationEstimateItems[parentIdx];
  if (!parent) return;
  operationEstimateItems.push({ id: nextEstimateTempId(), content: '', description: '', amount: 0, note: '', parentId: parent.id });
  renderOperationEstimateItemsTable(true);
}
// Xoá 1 dòng: dòng LÀ danh mục lớn (không có parentId) -> cascade xoá LUÔN toàn bộ danh mục con của nó
// (mirror đúng quy ước cascade xoá cha kéo theo con đã có sẵn ở deleteOperationWorkItem(), cây Công việc,
// lib/recordActions.js — chọn cascade thay vì chặn xoá cho nhất quán 1 quy ước xuyên suốt module này).
// Dòng LÀ danh mục con thì xoá đúng 1 dòng đó, không ảnh hưởng gì khác.
function removeOperationEstimateItemRow(idx) {
  const it = operationEstimateItems[idx];
  if (!it) return;
  if (it.parentId == null) {
    operationEstimateItems = operationEstimateItems.filter(x => x.id !== it.id && x.parentId !== it.id);
  } else {
    operationEstimateItems.splice(idx, 1);
  }
  renderOperationEstimateItemsTable(true);
}
function updateOperationEstimateItemField(idx, field, value) {
  const it = operationEstimateItems[idx];
  if (!it) return;
  // Chặn sửa tay "amount" của danh mục lớn ĐANG có con — số này server luôn ghi đè = tổng con, sửa tay ở
  // đây chỉ gây lệch số hiển thị tạm thời (input tương ứng đã bị ẩn/khoá ở renderOperationEstimateItemsTable()
  // rồi, đây là lớp chặn phòng thủ thứ 2 — cùng lý do "không tin riêng UI" như phía server).
  if (field === 'amount' && it.parentId == null && operationEstimateItems.some(c => c.parentId === it.id)) return;
  if (field === 'amount') it[field] = Number(String(value || '').replace(/\D/g, '')) || 0;
  else it[field] = value;
  // BUG THẬT phát hiện lúc kiểm tra lại VHST-3 sau phản hồi người dùng ("không tạo được danh mục con"):
  // populateEstimateNewItemParentSelect() trước đây CHỈ được gọi trong renderOperationEstimateItemsTable()
  // (tức lúc thêm/xoá dòng hoặc mở lại modal) — KHÔNG gọi ở đây (input "content" gõ từng phím, cố tình
  // KHÔNG render lại cả bảng để giữ nguyên con trỏ/focus, xem chú thích ngay trên). Hệ quả: gõ Nội Dung
  // xong bấm "➕ Thêm Hạng Mục" NGAY (thao tác tự nhiên nhất) thì dropdown "đây là danh mục con của..."
  // VẪN CHƯA kịp có dòng vừa gõ làm lựa chọn cha (chỉ patch xong ở LẦN thêm/xoá dòng KẾ TIẾP, quá trễ) —
  // dòng mới luôn bị thêm thành danh mục LỚN (parentId=null) dù người dùng tưởng đã chọn được cha, đúng y
  // hệt hiện tượng "2 dòng cùng cấp, Tổng Chi Phí cộng phẳng" trong ảnh chụp người dùng gửi. Chỉ cần
  // refresh riêng dropdown (KHÔNG render lại toàn bảng) mỗi khi content đổi là đủ khớp lại đúng dữ liệu.
  // field==='content': refresh CẢ 2 nơi liệt kê "danh mục lớn hiện có" — dropdown DUY NHẤT cho dòng SẮP
  // thêm (populateEstimateNewItemParentSelect(), như cũ) VÀ cột "Cha" ở MỖI DÒNG ĐÃ RENDER (mới thêm ở
  // đợt sửa lỗi lần 2 — nếu không refresh, <select> ở cột Cha của các dòng khác vẫn giữ NGUYÊN danh sách
  // lúc bảng được render lần cuối, tức KHÔNG có dòng vừa gõ xong làm lựa chọn, dù người dùng vừa gõ xong).
  // KHÔNG render lại cả bảng (giữ nguyên lý do render riêng populateEstimateNewItemParentSelect()) — chỉ
  // cập nhật lại <option> bên trong từng <select> đã có sẵn, không đụng tới input đang được gõ.
  if (field === 'content') {
    populateEstimateNewItemParentSelect();
    document.querySelectorAll('#operationEstimateItemsTableBody select[data-op-change="changeOperationEstimateItemParent"]').forEach((sel) => {
      const rowIdx = Number(sel.dataset.idx);
      const rowItem = operationEstimateItems[rowIdx];
      if (rowItem) sel.innerHTML = buildEligibleParentOptionsFor(rowItem);
    });
  }
  recalcOperationEstimateItemsTotal();
}
// Chi phí HIỆU LỰC của 1 hạng mục — danh mục lớn có >=1 con thì = tổng amount các con (chỉ tính con có
// Nội dung, khớp đúng validItems ở server sẽ bỏ dòng trống); còn lại (danh mục lớn không con / danh mục
// con) thì = amount tự nhập, mirror CHÍNH XÁC roll-up ở submitOperationEstimate() (lib/recordActions.js).
function operationEstimateEffectiveAmount(it) {
  if (it.parentId != null) return it.amount || 0;
  const children = operationEstimateItems.filter(c => c.parentId === it.id && (c.content || '').trim());
  if (!children.length) return it.amount || 0;
  return children.reduce((sum, c) => sum + (c.amount || 0), 0);
}
// "Chi Phí Còn Lại" (hiển thị LIVE, KHÔNG chặn submit — số âm hiển thị đỏ để cảnh báo trực quan, server
// KHÔNG chặn vượt ngân sách) — cập nhật lại mỗi khi hàm này chạy, tức mọi thêm/sửa/xoá dòng. CHỈ cộng
// danh mục LỚN (parentId rỗng) — con đã nằm trong roll-up của cha ở operationEstimateEffectiveAmount(),
// cộng thêm sẽ tính đúp (mirror estimateTotalAmount ở server).
function recalcOperationEstimateItemsTotal() {
  const total = operationEstimateItems
    .filter(it => (it.content || '').trim() && it.parentId == null)
    .reduce((sum, it) => sum + operationEstimateEffectiveAmount(it), 0);
  const totalEl = document.getElementById('operationEstimateItemsTotalDisplay');
  if (totalEl) totalEl.innerText = total.toLocaleString('vi-VN');
  const remainingEl = document.getElementById('operationEstimateRemainingBudgetDisplay');
  if (remainingEl) {
    if (currentEstimateBudgetMissing) {
      remainingEl.innerText = '(chưa nhập Ngân sách phê duyệt)';
      remainingEl.classList.remove('text-red-600');
    } else {
      const remaining = currentEstimateBudget - total;
      remainingEl.innerText = `${remaining.toLocaleString('vi-VN')} VNĐ`;
      remainingEl.classList.toggle('text-red-600', remaining < 0);
    }
  }
  return total;
}
// Dropdown "đây là danh mục con của [chọn danh mục lớn]" cạnh nút "➕ Thêm Hạng Mục" — chỉ liệt kê danh
// mục LỚN hiện có (parentId rỗng, có Nội dung) làm cha, đúng luật "chỉ 2 cấp" (con không được làm cha).
function populateEstimateNewItemParentSelect() {
  const sel = document.getElementById('selEstimateNewItemParent');
  if (!sel) return;
  const prevValue = sel.value;
  const topItems = operationEstimateItems.filter(it => it.parentId == null && (it.content || '').trim());
  sel.innerHTML = `<option value="">— Không, đây là danh mục lớn —</option>` +
    topItems.map(it => `<option value="${it.id}">${escapeHtml(it.content)}</option>`).join('');
  if (topItems.some(it => String(it.id) === prevValue)) sel.value = prevValue;
}
// BUG THẬT phát hiện lúc kiểm tra lại LẦN THỨ 2 sau phản hồi người dùng ("vẫn chưa tạo được danh mục
// con" dù đợt trước đã sửa timing dropdown): trước đây CHỈ có đúng 1 cách gán cha — chọn TRƯỚC ở dropdown
// "Dòng mới thêm — thuộc danh mục lớn nào?" RỒI MỚI bấm "➕ Thêm Hạng Mục". Thao tác tự nhiên nhất của
// người dùng thật (bấm "➕ Thêm Hạng Mục" nhiều lần để tạo sẵn vài dòng trống RỒI MỚI gõ Nội Dung từng
// dòng — không hề đụng tới dropdown đó lúc thêm) khiến MỌI dòng luôn là danh mục lớn (parentId=null) —
// KHÔNG có cách nào đổi 1 dòng ĐÃ CÓ SẴN thành danh mục con sau khi đã gõ xong nội dung. Fix: thêm 1 cột
// "Cha" NGAY TRÊN MỖI DÒNG (không chỉ ở dòng sắp thêm) — cho phép gán/đổi cha bất kỳ lúc nào qua
// changeOperationEstimateItemParent() bên dưới, không bắt buộc phải làm đúng thứ tự chọn-trước-rồi-thêm.
function buildEligibleParentOptionsFor(it) {
  const topItems = operationEstimateItems.filter(x => x.parentId == null && x.id !== it.id && (x.content || '').trim());
  return [`<option value="">— Danh mục lớn —</option>`]
    .concat(topItems.map(x => `<option value="${x.id}"${it.parentId === x.id ? ' selected' : ''}>${escapeHtml(x.content)}</option>`))
    .join('');
}
// Đổi cha của 1 DÒNG ĐÃ CÓ SẴN (gọi từ <select> ở cột "Cha" của MỖI dòng, xem OP_CHANGE_ACTIONS) — server
// vẫn tự chặn lại lần nữa lúc lưu (không tin riêng UI, xem submitOperationEstimate() ở lib/recordActions.js).
function changeOperationEstimateItemParent(idx, value) {
  const it = operationEstimateItems[idx];
  if (!it) return;
  const newParentId = value ? Number(value) : null;
  if (newParentId === it.id) return; // phòng thủ — UI không liệt kê chính nó trong danh sách chọn
  // Luật "CHỈ 2 CẤP": 1 danh mục ĐANG có con không được trở thành con của danh mục khác (select cho dòng
  // này đã bị ẩn ở renderOperationEstimateItemRow() — đây là lớp chặn phòng thủ thứ 2).
  if (newParentId != null && operationEstimateItems.some(c => c.parentId === it.id)) return;
  if (newParentId != null) {
    const parent = operationEstimateItems.find(p => p.id === newParentId);
    if (!parent || parent.parentId != null) return; // cha phải là 1 danh mục LỚN đang tồn tại
  }
  it.parentId = newParentId;
  renderOperationEstimateItemsTable(true);
}
// depth 0 = danh mục lớn (mirror indent buildOperationWorkItemRow(): depth*4 khoảng trắng + "↳ " nếu > 0,
// dùng LẠI đúng quy ước hiển thị cây đã có sẵn cho cây Công việc, không bày ra kiểu hiển thị mới).
function renderOperationEstimateItemRow(it, idx, depth, editable, sttNo) {
  const indent = '&nbsp;'.repeat(depth * 4) + (depth > 0 ? '↳ ' : '');
  const hasChildren = depth === 0 && operationEstimateItems.some(c => c.parentId === it.id && (c.content || '').trim());
  const effectiveAmount = operationEstimateEffectiveAmount(it);
  const amountCell = (!editable)
    ? `<td class="border p-1 text-right font-semibold">${effectiveAmount.toLocaleString('vi-VN')}</td>`
    : hasChildren
      ? `<td class="border p-1 text-right text-gray-500 italic bg-gray-50">${effectiveAmount.toLocaleString('vi-VN')}<div class="text-[10px] font-normal">🔢 Tự động tính từ ${operationEstimateItems.filter(c => c.parentId === it.id && (c.content || '').trim()).length} danh mục con</div></td>`
      : `<td class="border p-1"><input type="text" inputmode="numeric" value="${formatMoneyDisplay(it.amount)}" data-op-input="updateOperationEstimateItemField" data-idx="${idx}" data-field="amount" class="w-full border-0 p-0.5 text-xs focus:outline-none money-input"></td>`;
  const parentCell = editable
    ? (hasChildren
        ? `<td class="border p-1 text-center text-[10px] text-gray-400 italic" title="Danh mục đang có con, không thể trở thành con của danh mục khác">—</td>`
        : `<td class="border p-1"><select data-op-change="changeOperationEstimateItemParent" data-idx="${idx}" class="w-full border-0 p-0.5 text-[10px] bg-white focus:outline-none">${buildEligibleParentOptionsFor(it)}</select></td>`)
    : `<td class="border p-1 text-[10px] text-gray-500">${it.parentId != null ? 'Danh mục con' : ''}</td>`;
  const contentCell = editable
    ? `<td class="border p-1">${indent}<input value="${escapeHtml(it.content)}" data-op-input="updateOperationEstimateItemField" data-idx="${idx}" data-field="content" class="w-auto border-0 p-0.5 text-xs focus:outline-none" placeholder="Nội dung" data-style="width:calc(100% - ${depth * 32 + 4}px)"></td>`
    : `<td class="border p-1">${indent}${escapeHtml(it.content)}</td>`;
  const descCell = editable
    ? `<td class="border p-1"><input value="${escapeHtml(it.description || '')}" data-op-input="updateOperationEstimateItemField" data-idx="${idx}" data-field="description" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Mô tả"></td>`
    : `<td class="border p-1">${escapeHtml(it.description || '')}</td>`;
  const noteCell = editable
    ? `<td class="border p-1"><input value="${escapeHtml(it.note)}" data-op-input="updateOperationEstimateItemField" data-idx="${idx}" data-field="note" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Lưu ý"></td>`
    : `<td class="border p-1">${escapeHtml(it.note || '')}</td>`;
  const addChildBtn = depth === 0
    ? `<button type="button" data-op="addOperationEstimateChildRow" data-idx="${idx}" class="text-xs px-1.5 py-0.5 bg-emerald-100 text-emerald-700 rounded font-bold hover:bg-emerald-200 mr-1" title="Thêm danh mục con">+ Con</button>`
    : '';
  // Mục "Người Phụ Trách": người CHỈ phụ trách 1 phần (editable=true nhưng estimateIsFullManager=false)
  // KHÔNG được xoá chính danh mục lớn họ đang phụ trách (đã xác nhận người dùng) — chỉ toàn quyền hồ sơ
  // mới xoá được danh mục LỚN; danh mục CON (depth>0) vẫn xoá được bình thường ở cả 2 vai trò.
  const canDeleteThisRow = editable && (depth > 0 || estimateIsFullManager);
  const actionCell = editable
    ? `<td class="border p-1 text-center whitespace-nowrap">${addChildBtn}${canDeleteThisRow ? `<button type="button" data-op="removeOperationEstimateItemRow" data-idx="${idx}" class="text-red-600 font-bold hover:text-red-800" title="Xoá dòng${depth === 0 ? ' (xoá cả danh mục con nếu có)' : ''}">✕</button>` : ''}</td>`
    : `<td class="border p-1"></td>`;
  const sttCell = `<td class="border p-1 text-center">${depth === 0 ? (Number.isInteger(sttNo) ? sttNo : '') : ''}</td>`;
  // Mục "Người Phụ Trách danh mục lớn" — CHỈ có ở depth 0. Toàn quyền hồ sơ + đang sửa (editable &&
  // estimateIsFullManager): ô chọn nhiều người (renderPeopleMultiSelect(), populate SAU khi gán
  // innerHTML — xem renderOperationEstimateItemsTable()). Còn lại (chỉ phụ trách 1 phần, hoặc chỉ xem):
  // hiện dạng chữ thuần (không sửa được — chỉ toàn quyền hồ sơ mới đổi được người phụ trách, đã xác nhận
  // người dùng).
  const assigneeCell = depth !== 0
    ? `<td class="border p-1"></td>`
    : (editable && estimateIsFullManager
      ? `<td class="border p-1"><div id="estimateAssigneePicker_${idx}" class="text-[10px]"></div></td>`
      : `<td class="border p-1 text-[10px] text-gray-600">${(it.assignedToNames || []).map(escapeHtml).join(', ') || '<span class="text-gray-400 italic">Chưa gán</span>'}</td>`);
  // "Tệp Đính Kèm" — CHỈ có ở danh mục LỚN (depth 0). SỬA LẠI theo yêu cầu người dùng ("người phụ trách
  // công việc không tự upload tài liệu, CHỈ XEM thôi, người phụ trách hồ sơ mới làm được"): CHỈ toàn
  // quyền hồ sơ (estimateIsFullManager) mới thêm/xoá được tệp — cùng phạm vi với cột "Người Phụ Trách" ở
  // trên, KHÔNG còn dùng `editable` chung nữa (khác đợt đầu tiên). Người chỉ phụ trách 1 phần vẫn XEM/
  // TẢI được tệp bình thường (quyền đó không đổi, xem checker operationEstimateAttachment ở
  // lib/fileAuthz.js) — chỉ mất quyền tự thêm/xoá (server cũng chặn tường minh, xem submitOperationEstimate()
  // ở lib/recordActions.js — không chỉ ẩn UI). moduleKey 'operationEstimate' ở uploadFileToServer() (mặc
  // định .pdf/.docx/.xlsx, xem MODULE_DEFAULT_ALLOWED_EXT ở routes/upload.js) — file chỉ THẬT SỰ lưu vào
  // hồ sơ sau khi bấm "💾 Lưu Danh Mục Đầu Tư" (giống mọi field khác của dòng).
  const canEditAttachments = editable && estimateIsFullManager;
  // B3 (11/2026, yêu cầu QA "có chức năng tải file đính kèm" cho Danh Mục Đầu Tư) — thêm "⬇️" cạnh link
  // xem, cùng pattern attachmentDownloadUrl() đã dùng ở A4 (Sửa Chữa). Không cần sửa server — quyền tải
  // estimateItems[].attachments[].fileUrl đã có sẵn ở lib/fileAuthz.js.
  const attachmentsListHTML = (it.attachments || []).map((a, aIdx) => `
      <div class="flex items-center gap-1">
        <a href="#" data-op="viewOperationEstimateAttachment" data-idx="${idx}" data-att-idx="${aIdx}" class="text-blue-600 underline truncate max-w-[100px]" title="${escapeHtml(a.fileName || '')}">📎 ${escapeHtml(a.fileName || 'Tệp đính kèm')}</a>
        <a href="${attachmentDownloadUrl(a.fileUrl, null, a.fileName, (OPERATION_KIND_META[currentEstimateKind] || {}).list?.().find(x => x.id === currentEstimateRecordId)?.code)}" download="${escapeHtml(a.fileName || '')}" class="text-emerald-700 font-bold" title="Tải tệp">⬇️</a>
        ${canEditAttachments ? `<button type="button" data-op="removeOperationEstimateAttachment" data-idx="${idx}" data-att-idx="${aIdx}" class="text-red-500 font-bold" title="Xoá tệp">✕</button>` : ''}
      </div>`).join('');
  const attachCell = depth !== 0
    ? `<td class="border p-1"></td>`
    : `<td class="border p-1 text-[10px] space-y-0.5">
        ${attachmentsListHTML || (!canEditAttachments ? '<span class="text-gray-400 italic">Chưa có tệp</span>' : '')}
        ${canEditAttachments ? `<label class="text-cyan-700 font-bold cursor-pointer hover:underline block">+ Thêm tệp<input type="file" accept=".pdf,.docx,.xlsx" multiple data-op-change="onOperationEstimateAttachmentFileChange" data-idx="${idx}" class="hidden"></label>` : ''}
      </td>`;
  return `<tr>${sttCell}${parentCell}${contentCell}${descCell}${amountCell}${noteCell}${assigneeCell}${attachCell}${actionCell}</tr>`;
}
function renderOperationEstimateItemsTable(editable) {
  const tbody = document.getElementById('operationEstimateItemsTableBody');
  if (!tbody) return;
  const topItems = operationEstimateItems.filter(it => it.parentId == null);
  const rowsHtml = [];
  topItems.forEach((top, sttNo) => {
    const topIdx = operationEstimateItems.indexOf(top);
    rowsHtml.push(renderOperationEstimateItemRow(top, topIdx, 0, editable, sttNo + 1));
    operationEstimateItems.filter(c => c.parentId === top.id).forEach((child) => {
      const childIdx = operationEstimateItems.indexOf(child);
      rowsHtml.push(renderOperationEstimateItemRow(child, childIdx, 1, editable, null));
    });
  });
  tbody.innerHTML = rowsHtml.join('') || `<tr><td colspan="9" class="text-center p-4 text-gray-400 italic">Chưa có hạng mục nào.</td></tr>`;
  // Populate ô chọn nhiều người "Người Phụ Trách" của MỖI danh mục lớn — SAU khi tbody.innerHTML đã gán
  // xong (renderPeopleMultiSelect() cần container đã có mặt trong DOM, xem chú thích ở
  // renderOperationEstimateItemRow() ngay trên). CHỈ chạy khi toàn quyền hồ sơ + đang sửa — người chỉ
  // phụ trách 1 phần thấy đúng dạng chữ thuần (không có container picker nào để populate).
  if (editable && estimateIsFullManager) {
    topItems.forEach((top) => {
      const topIdx = operationEstimateItems.indexOf(top);
      // B2 (11/2026, QA: "ô gợi ý Người Phụ Trách DMĐT che mất bảng") — truyền dropdownSizeClass thu hẹp
      // (thấp + hẹp hơn mặc định max-h-40/w-full) CHỈ riêng ở đây, các nơi gọi renderPeopleMultiSelect()
      // khác (owiAssignedToPicker, groupMembersPicker, fwdPeoplePicker...) không truyền gì -> giữ đúng
      // mặc định cũ, không đổi hành vi.
      renderPeopleMultiSelect(`estimateAssigneePicker_${topIdx}`, (typeof DB !== 'undefined' ? (DB.users || []) : []).filter(u => u.active !== false), top.assignedToUsernames || [], 'estimate-assignee', {}, 'max-h-24 overflow-y-auto w-64');
    });
  }
  populateEstimateNewItemParentSelect();
  recalcOperationEstimateItemsTotal();
}

function openOperationEstimateModal(kind, id) {
  currentEstimateKind = kind;
  currentEstimateRecordId = id;
  const meta = OPERATION_KIND_META[kind];
  const o = meta.list().find(x => x.id === id);
  if (!o) return;
  const kindLabel = kind === 'operationStoreOpenings' ? 'Mở mới' : 'Sửa chữa';
  document.getElementById('operationEstimateModalTitle').innerText = `📁 Danh Mục Đầu Tư — ${kindLabel}: ${meta.titleField(o)} (${o.code})`;
  document.getElementById('operationEstimateModalSub').innerText = `Phòng ban: ${o.dept} | Người tạo: ${o.creatorName}`;
  // "Ngân Sách Còn Lại" = Ngân Sách Phê Duyệt (field RIÊNG approvedBudget, nhập lúc lập hồ sơ, ĐỘC LẬP
  // với estimatedBudget/amount) − tổng Danh mục đầu tư — xem recalcOperationEstimateItemsTotal(). Hồ sơ
  // CŨ chưa có approvedBudget -> currentEstimateBudgetMissing = true, hiện "(chưa nhập...)" thay vì 0.
  currentEstimateBudgetMissing = (o.approvedBudget === undefined || o.approvedBudget === null);
  currentEstimateBudget = currentEstimateBudgetMissing ? 0 : (Number(o.approvedBudget) || 0);

  // Tương thích ngược: hồ sơ cũ lưu field "name" (trước Mục F), fallback content: it.content ?? it.name.
  // Giữ nguyên `id` (nếu có — hồ sơ cũ trước khi có id thì không, tự gán id TẠM ở đây, server sẽ gán id
  // thật mới lúc lưu) để route estimate/submit đối chiếu đúng hạng mục nào giữ nguyên/hạng mục nào mới —
  // KHÔNG liên quan gì tới cây công việc Thực hiện (2 khái niệm ĐỘC LẬP, quyết định thiết kế, xem chú
  // thích đầy đủ ở routes/records.js ngay trước 2 route estimate/submit). `parentId` (Mục "Danh mục đầu
  // tư 2 cấp") giữ nguyên nếu hồ sơ đã có, mặc định null (danh mục lớn) cho hồ sơ cũ chưa có field này.
  // Reset bộ đếm id TẠM mỗi lần mở modal — không cần liên tục qua nhiều lần mở, chỉ cần DUY NHẤT trong
  // phạm vi 1 lần sửa/lưu (xem nextEstimateTempId()).
  estimateTempIdCounter = -1;
  operationEstimateItems = (o.estimateItems && o.estimateItems.length)
    ? o.estimateItems.map(it => ({ id: it.id != null ? it.id : nextEstimateTempId(), content: it.content ?? it.name ?? '', description: it.description || '', amount: it.amount || 0, note: it.note || '', parentId: it.parentId ?? null, assignedToUsernames: it.assignedToUsernames || [], assignedToNames: it.assignedToNames || [], attachments: it.attachments || [] }))
    : [];
  // Mục "Người Phụ Trách danh mục lớn" — toàn quyền hồ sơ (canCreateOperationEstimateClient) mới thấy/sửa
  // TOÀN BỘ estimateItems; người CHỈ phụ trách 1 phần (canOwnEstimateCategoryClient, KHÔNG toàn quyền)
  // chỉ được nạp ĐÚNG (các) danh mục lớn họ phụ trách + con của nó vào bộ nhớ — danh mục khác KHÔNG hề
  // được tải vào trình duyệt (không chỉ ẩn UI, tránh rò rỉ dữ liệu danh mục người khác qua DevTools/Network
  // tab). Khớp đúng phương án đã xác nhận với người dùng: "chỉ nhìn thấy danh mục đầu tư do mình phụ trách".
  estimateIsFullManager = canCreateOperationEstimateClient(currentUser, kind, o);
  const isOwnerScoped = !estimateIsFullManager && canOwnEstimateCategoryClient(currentUser, o);
  if (isOwnerScoped) {
    const ownedTopIds = new Set(operationEstimateItems.filter(it => it.parentId == null && it.assignedToUsernames.includes(currentUser.username)).map(it => it.id));
    operationEstimateItems = operationEstimateItems.filter(it => it.parentId == null ? ownedTopIds.has(it.id) : ownedTopIds.has(it.parentId));
  }
  // "Danh mục đầu tư lập xong có thể sửa để thêm bớt công việc" — APPROVED KHÔNG còn là ngõ cụt, vẫn sửa
  // được như DRAFT (server submitOperationEstimate() đã nhận lại từ APPROVED, xem lib/recordActions.js).
  const editable = (o.estimateStatus === 'DRAFT' || !o.estimateStatus || o.estimateStatus === 'APPROVED') && (estimateIsFullManager || isOwnerScoped);
  // Chỉ toàn quyền hồ sơ mới được thêm danh mục LỚN mới (rỗng, chưa có Nội dung) — người chỉ phụ trách 1
  // phần luôn có sẵn ít nhất 1 danh mục lớn (chính danh mục họ phụ trách, vừa lọc ở trên) nên không bao
  // giờ rơi vào nhánh này.
  if (editable && estimateIsFullManager && operationEstimateItems.length === 0) operationEstimateItems.push({ id: nextEstimateTempId(), content: '', description: '', amount: 0, note: '', parentId: null, assignedToUsernames: [], assignedToNames: [] });
  document.getElementById('operationEstimateItemsEditControls').classList.toggle('hidden', !editable);
  document.getElementById('operationEstimateFullManagerOnlyControls').classList.toggle('hidden', !estimateIsFullManager);
  renderOperationEstimateItemsTable(editable);

  const historyHTML = (o.estimateHistory || []).map(h => `
    <div class="bg-white p-2 rounded border text-xs space-y-1">
      <div class="flex justify-between font-bold text-gray-700">
        <span>${escapeHtml(h.approver || '')} (${escapeHtml(h.username || '')})</span>
        <span class="text-gray-400 font-normal">${escapeHtml(h.time || '')}</span>
      </div>
      <div class="text-gray-600">Hành động: <span class="font-bold text-blue-600">${escapeHtml(h.action)}</span>${h.step ? ` — Bước ${h.step}` : ''}</div>
      ${h.comment ? `<div class="text-gray-800 bg-amber-50 p-1.5 rounded border italic">"${escapeHtml(h.comment)}"</div>` : ''}
    </div>
  `).join('');
  document.getElementById('operationEstimateModalHistory').innerHTML = historyHTML || '<div class="text-gray-400 italic">Chưa có lịch sử xử lý.</div>';

  const controls = document.getElementById('operationEstimateModalControls');

  if (editable) {
    // Mục H: module Vận Hành > Siêu Thị không còn qua bước phê duyệt của ai khác — bấm Lưu là hoàn tất
    // NGAY (estimateStatus DRAFT -> APPROVED trực tiếp, xem submitOperationEstimate() ở lib/recordActions.js).
    // Đã lưu rồi (APPROVED) vẫn sửa/lưu lại được — Tổng/Ngân sách còn lại + trạng thái vòng đời hồ sơ
    // (operationRecordStageStatus()) LUÔN tính lại trực tiếp từ danh mục nên tự đúng ngay, không cần
    // bước đồng bộ nào thêm. Công việc ở Thực hiện VẪN LÀ 1 cây độc lập về bản chất (tự thêm/sửa/xoá tay
    // như trước) — NHƯNG từ 11/2026, hạng mục nào VỪA thêm/sửa trong CHÍNH lần bấm Lưu này mà đã có Người
    // Phụ Trách + chưa từng có Công Việc liên kết sẽ tự được "mồi" tạo sẵn 1 Công Việc Gốc/Con tương ứng
    // (xem buildAutoWorkItemsFromEstimate(), lib/recordActions.js) — chỉ đúng 1 lần, sau đó độc lập hoàn
    // toàn như cây Công việc vẫn luôn vậy.
    const resaveNote = o.estimateStatus === 'APPROVED'
      ? `<p class="text-[11px] text-gray-500 italic mt-1">Sửa xong danh mục, các số Tổng/Còn lại và trạng thái hồ sơ tự cập nhật ngay. Hạng mục vừa thêm/sửa có Người Phụ Trách sẽ tự có Công Việc tương ứng ở Thực hiện (nếu chưa có) — Công việc vẫn thêm/sửa/xoá riêng được như bình thường.</p>` : '';
    controls.innerHTML = `<div class="flex flex-col items-end gap-1"><button data-op="submitOperationEstimateForApproval" class="bg-cyan-600 text-white px-5 py-2 rounded font-bold hover:bg-cyan-700 text-xs">💾 Lưu Danh Mục Đầu Tư</button>${resaveNote}</div>`;
  } else if (o.estimateStatus === 'REJECTED' && canCreateOperationEstimateClient(currentUser, kind, o)) {
    // Nhánh này chỉ còn khả năng xảy ra với hồ sơ CŨ (trước Mục H) từng bị Từ chối — hồ sơ MỚI từ giờ
    // không còn ai duyệt/từ chối nữa (đi thẳng DRAFT -> APPROVED, xem submitOperationEstimate()), giữ lại
    // lối quay lại DRAFT này chỉ để xử lý nốt dữ liệu cũ còn tồn REJECTED.
    controls.innerHTML = `<div class="flex justify-end"><button data-op="resetOperationEstimateToDraft" class="bg-amber-600 text-white px-5 py-2 rounded font-bold hover:bg-amber-700 text-xs">🔁 Lập Lại Danh Mục Đầu Tư</button></div>`;
  } else if (o.estimateStatus === 'APPROVED') {
    controls.innerHTML = `<span class="text-emerald-600 font-bold text-xs">✅ Danh mục đầu tư đã lưu xong.</span>`;
  } else {
    controls.innerHTML = `<span class="text-gray-500 italic text-xs">Bạn chỉ có quyền xem danh mục đầu tư này.</span>`;
  }

  document.getElementById('operationEstimateModal').classList.remove('hidden');
}
function closeOperationEstimateModal() {
  document.getElementById('operationEstimateModal').classList.add('hidden');
  currentEstimateKind = null; currentEstimateRecordId = null;
}

async function submitOperationEstimateForApproval() {
  const kind = currentEstimateKind, id = currentEstimateRecordId;
  const sourceRecord = OPERATION_KIND_META[kind]?.list().find(x => x.id === id);
  if (!canEditOperationEstimateClient(currentUser, kind, sourceRecord)) return alert('⛔ Bạn không có quyền lập danh mục đầu tư!');
  // Người Phụ Trách danh mục lớn — CHỈ toàn quyền hồ sơ (estimateIsFullManager) mới đọc lại ô chọn nhiều
  // người trên MỖI danh mục lớn để gửi kèm "assignedTo" (server lib/recordActions.js resolveOperationAssignedTo()
  // đối chiếu lại users thật + ghi ra assignedToUsernames/Names). Người chỉ phụ trách 1 phần KHÔNG có ô
  // này (xem renderOperationEstimateItemRow()) nên KHÔNG gửi field này — server tự giữ nguyên giá trị cũ.
  const validItems = operationEstimateItems.filter(it => (it.content || '').trim()).map((it) => {
    if (it.parentId != null || !estimateIsFullManager) return it;
    const idx = operationEstimateItems.indexOf(it);
    const assignedTo = [...document.querySelectorAll(`#estimateAssigneePicker_${idx} input.estimate-assignee:checked`)].map(cb => cb.value);
    return { ...it, assignedTo };
  });
  if (!validItems.length) return alert('Vui lòng nhập ít nhất 1 hạng mục hợp lệ (có Nội Dung)!');
  let result;
  try {
    result = await callRecordAction(kind, id, 'estimate/submit', { items: validItems });
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const meta = OPERATION_KIND_META[kind];
  const arr = meta.list();
  const idx = arr.findIndex(x => x.id === id);
  if (idx !== -1) arr[idx] = result.item;
  // Tự động tạo Công Việc từ Danh Mục Đầu Tư (MỚI, 11/2026) — server có thể đã âm thầm tạo thêm Công
  // Việc Gốc/Con (xem buildAutoWorkItemsFromEstimate(), lib/recordActions.js) ngay trong lượt lưu này.
  // DB.operationWorkItems chỉ tải 1 LẦN lúc initDatabase() (không tự fetch lại) — PHẢI tự đẩy thẳng các
  // work item vừa tạo vào đây, nếu không người dùng mở Thực Hiện ngay sau khi Lưu sẽ thấy "Chưa có công
  // việc nào" dù server đã tạo xong (chỉ đúng lại sau khi F5/đăng nhập lại — lỗi thật phát hiện khi làm
  // demo tính năng này).
  if (Array.isArray(result.autoCreatedWorkItems) && result.autoCreatedWorkItems.length) {
    DB.operationWorkItems = DB.operationWorkItems || [];
    DB.operationWorkItems.push(...result.autoCreatedWorkItems);
  }
  // Mục H: không còn ai khác cần duyệt Danh mục đầu tư — bỏ notifyUsersByEmail('NOTIFY_APPROVAL_NEEDED').
  alert('✅ Đã lưu danh mục đầu tư!');
  renderOperationEstimateList();
  openOperationEstimateModal(kind, id);
  refreshApprovalSurfaces();
}

// ---------- Import/Export Excel Danh Mục Đầu Tư — mẫu tiếng Việt, dùng lại
// downloadXlsxFromServer()/POST /api/admin/export-xlsx có sẵn cho XUẤT; NHẬP đọc qua
// routes/operationImport.js (server parse, trả JSON) rồi GỘP vào operationEstimateItems đang sửa —
// người dùng vẫn phải bấm "💾 Lưu Danh Mục Đầu Tư" như thêm tay, KHÔNG tự ghi thẳng. ----------
// Export dùng operationEstimateEffectiveAmount() (KHÔNG phải it.amount thẳng) — danh mục lớn có con thì
// it.amount không tự đồng bộ realtime lúc gõ (chỉ hiển thị ở UI qua hàm này), xuất Excel phải khớp đúng
// số roll-up đang hiển thị, không xuất nhầm 0/giá trị cũ. Thêm cột "Danh Mục Cha" để không mất thông tin
// cấu trúc 2 cấp khi xuất ra (import lại vẫn nạp phẳng — chưa hỗ trợ đọc lại cột này, chỉ để tham khảo).
async function exportOperationEstimateItems() {
  const validItems = operationEstimateItems.filter(it => (it.content || '').trim());
  if (!validItems.length) return alert('Chưa có hạng mục hợp lệ nào để xuất.');
  const columns = [
    { header: 'Nội Dung', key: 'content', width: 30 }, { header: 'Danh Mục Cha', key: 'parentLabel', width: 22 },
    { header: 'Mô Tả', key: 'description', width: 26 },
    { header: 'Chi Phí (VNĐ)', key: 'amount', width: 18 }, { header: 'Lưu Ý', key: 'note', width: 22 },
    // "Người Phụ Trách" — theo yêu cầu người dùng ("mẫu file dạng mục đầu tư thêm cột người phụ trách để
    // upload cho khớp"). CHỈ có ý nghĩa ở danh mục LỚN (parentId rỗng, rỗng ở dòng con) — CHỈ để tham
    // khảo, giống hệt cột "Danh Mục Cha" ở trên: import KHÔNG đọc lại cột này (mọi dòng nhập từ Excel
    // luôn vào làm danh mục lớn MỚI/chưa gán ai, xem confirmOperationEstimateImport()) — người toàn quyền
    // hồ sơ vẫn phải tự gán lại qua ô chọn người sau khi gộp, không tự động khớp theo tên trong cột này.
    { header: 'Người Phụ Trách', key: 'assignedToLabel', width: 26 }
  ];
  const rows = validItems.map(it => {
    const parent = it.parentId != null ? operationEstimateItems.find(p => p.id === it.parentId) : null;
    return { content: it.content, parentLabel: parent ? parent.content : '', description: it.description || '', amount: operationEstimateEffectiveAmount(it), note: it.note || '', assignedToLabel: it.parentId == null ? (it.assignedToNames || []).join(', ') : '' };
  });
  await downloadXlsxFromServer('Danh_Muc_Dau_Tu.xlsx', 'Danh Mục Đầu Tư', columns, rows);
}
// So trùng Nội Dung với operationEstimateItems ĐANG SỬA (bảng hạng mục hiện tại trên màn) — cùng công
// thức chuẩn hoá với normalizeDedupKey() (lib/importDedup.js) nhưng viết lại tại client vì trình duyệt
// không import được module phía server; route parse-import không biết đang sửa hồ sơ nào (không có
// sourceId cụ thể ở bước đọc file, xem chú thích routes/operationImport.js) nên chỉ tự đánh dấu được
// duplicateInFile, còn duplicateExisting phải tự tính ở đây.
function operationEstimateImportNormalizeText(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

let operationEstimateImportPreviewItems = [];
async function onOperationEstimateImportFileChange(event) {
  const file = event.target.files[0];
  operationEstimateImportPreviewItems = [];
  document.getElementById('operationEstimateImportPreviewWrap').classList.add('hidden');
  document.getElementById('operationEstimateImportConfirmBtn').classList.add('hidden');
  const statusEl = document.getElementById('operationEstimateImportStatus');
  if (!file) { statusEl.innerText = ''; return; }
  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/operation/estimate-parse-import', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    // duplicateExisting: so với CHÍNH bảng operationEstimateItems đang sửa trên màn (server không biết
    // đang sửa hồ sơ nào ở bước đọc file, chỉ tự đánh dấu được duplicateInFile).
    const existingTexts = new Set(operationEstimateItems.filter(it => (it.content || '').trim())
      .map(it => operationEstimateImportNormalizeText(it.content)));
    data.items.forEach((it, idx) => {
      it._idx = idx;
      if (!it.duplicateExisting) it.duplicateExisting = existingTexts.has(operationEstimateImportNormalizeText(it.content));
      // Mặc định BỎ CHỌN checkbox "Nhập" cho hạng mục nghi trùng (an toàn hơn), người dùng tự tick lại
      // nếu vẫn muốn thêm — không có khái niệm "ghi đè" ở đây (mỗi hạng mục là 1 dòng độc lập trong
      // bảng đang sửa), mirror ĐÚNG khuôn Budget Lines/Ngân Hàng Câu Hỏi Checklist.
      it.include = !it.duplicateInFile && !it.duplicateExisting;
    });
    operationEstimateImportPreviewItems = data.items;
    const dupCount = data.items.filter(it => it.duplicateInFile || it.duplicateExisting).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${data.items.length} hạng mục`
      + (dupCount ? `, ${dupCount} hạng mục NGHI TRÙNG (đã bỏ chọn sẵn, tick lại nếu vẫn muốn thêm).` : '.') + ' Chọn dòng cần gộp rồi bấm nút bên dưới.';
    document.getElementById('operationEstimateImportPreviewBody').innerHTML = data.items.map((it) => {
      const dupNote = it.duplicateInFile ? '⚠️ Trùng dòng khác trong file này'
        : (it.duplicateExisting ? '⚠️ Trùng Nội Dung đã có trong bảng đang sửa' : '');
      return `<tr class="border-t${dupNote ? ' bg-amber-50' : ''}">
        <td class="p-1"><input type="checkbox" data-op-change="toggleOperationEstimateImportRow" data-idx="${it._idx}" ${it.include ? 'checked' : ''}></td>
        <td class="p-1">${escapeHtml(it.content)}</td>
        <td class="p-1">${escapeHtml(it.description || '')}</td>
        <td class="p-1 text-right">${Number(it.amount || 0).toLocaleString('vi-VN')}</td>
        <td class="p-1">${escapeHtml((it.assignedTo || []).join(', '))}</td>
        <td class="p-1 text-amber-700">${escapeHtml([it.note, dupNote].filter(Boolean).join(' — '))}</td>
      </tr>`;
    }).join('');
    document.getElementById('operationEstimateImportPreviewWrap').classList.remove('hidden');
    if (data.items.length) document.getElementById('operationEstimateImportConfirmBtn').classList.remove('hidden');
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
  } finally {
    event.target.value = '';
  }
}
// Tick/bỏ tick 1 hạng mục xem trước (VD hạng mục bị đánh dấu nghi trùng, người dùng vẫn muốn thêm) — chỉ
// đổi cờ include, không render lại toàn bộ bảng, cùng khuôn toggleBudgetLineImportRow()/toggleChecklistImportRow().
function toggleOperationEstimateImportRow(idxStr) {
  const idx = Number(idxStr);
  const it = operationEstimateImportPreviewItems.find(x => x._idx === idx);
  if (it) it.include = !it.include;
}
// Gộp các hạng mục ĐƯỢC TICK CHỌN vào cuối bảng đang sửa (không thay thế) — người dùng vẫn phải bấm "💾
// Lưu Danh Mục Đầu Tư" như thêm tay bình thường sau đó (route parse-import CHƯA lưu gì, xem chú thích
// đầu file). Import chưa hỗ trợ đọc cột "Danh Mục Cha" — mọi dòng nhập từ Excel LUÔN vào làm danh mục
// lớn mới (parentId null, kèm id TẠM để dòng con thêm tay SAU đó có thể chọn làm cha qua dropdown).
function confirmOperationEstimateImport() {
  const selected = operationEstimateImportPreviewItems.filter(it => it.include);
  if (!selected.length) return alert('Chưa có hạng mục nào được chọn để gộp.');
  const activeUsers = (typeof DB !== 'undefined' ? (DB.users || []) : []).filter(u => u.active !== false);
  let unknownUsernames = [];
  operationEstimateItems = operationEstimateItems.filter(it => (it.content || '').trim());
  operationEstimateItems.push(...selected.map(it => {
    // Người Phụ Trách (mục 4 kế hoạch 10/2026) — đối chiếu lại DB.users NGAY tại đây (không tin nguyên
    // văn username từ file) để pre-check đúng ô renderPeopleMultiSelect() (đọc assignedToUsernames, xem
    // openOperationEstimateModal()) — username lạ/đã nghỉ việc bị BỎ QUA (không chặn cả dòng), gom lại
    // để báo cho người dùng biết mà tự chọn tay lại.
    const matched = (it.assignedTo || []).filter(u => activeUsers.some(usr => usr.username === u));
    const skipped = (it.assignedTo || []).filter(u => !matched.includes(u));
    if (skipped.length) unknownUsernames.push(...skipped);
    return {
      content: it.content, description: it.description, amount: it.amount, note: it.note,
      id: nextEstimateTempId(), parentId: null,
      assignedToUsernames: matched, assignedToNames: matched.map(u => activeUsers.find(usr => usr.username === u)?.name || u)
    };
  }));
  renderOperationEstimateItemsTable(true);
  document.getElementById('operationEstimateImportPreviewWrap').classList.add('hidden');
  document.getElementById('operationEstimateImportConfirmBtn').classList.add('hidden');
  document.getElementById('operationEstimateImportStatus').innerText = `✅ Đã gộp ${selected.length} hạng mục — kiểm tra lại rồi bấm Lưu Danh Mục Đầu Tư.`
    + (unknownUsernames.length ? ` ⚠️ ${[...new Set(unknownUsernames)].length} username Người Phụ Trách không tồn tại/đã nghỉ việc (đã bỏ qua, tự chọn lại tay nếu cần): ${[...new Set(unknownUsernames)].join(', ')}.` : '');
  operationEstimateImportPreviewItems = [];
}

// Lập lại dự toán sau khi bị Từ chối (REJECTED -> DRAFT) — khớp resetOperationEstimateToDraft() ở
// lib/recordActions.js (audit Đợt 5, Giai đoạn 4, đã xác nhận với người dùng cần thêm lối quay lại).
async function resetOperationEstimateToDraft() {
  const kind = currentEstimateKind, id = currentEstimateRecordId;
  const sourceRecord = OPERATION_KIND_META[kind]?.list().find(x => x.id === id);
  if (!canCreateOperationEstimateClient(currentUser, kind, sourceRecord)) return alert('⛔ Bạn không có quyền lập dự toán!');
  let result;
  try {
    result = await callRecordAction(kind, id, 'estimate/reset', {});
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const meta = OPERATION_KIND_META[kind];
  const arr = meta.list();
  const idx = arr.findIndex(x => x.id === id);
  if (idx !== -1) arr[idx] = result.item;
  alert('✅ Đã lập lại dự toán — chỉnh sửa hạng mục rồi gửi duyệt lại.');
  renderOperationEstimateList();
  openOperationEstimateModal(kind, id);
}

// confirmProcessOperationEstimate()/processOperationEstimate() (Duyệt/Từ chối/Yêu cầu bổ sung Danh mục
// đầu tư) ĐÃ XOÁ — chủ ứng dụng xác nhận Vận Hành > Siêu Thị không có bước phê duyệt nào cả, kể cả Dự
// toán (submitOperationEstimateForApproval() ở trên lưu thẳng DRAFT -> APPROVED, không qua ai duyệt).

// ==========================================
// VẬN HÀNH > "SIÊU THỊ" > THỰC HIỆN + NGHIỆM THU — cây công việc đa cấp dbo.OperationWorkItems
// (lib/operationWorkItemStore.js), quyền: toàn quyền quản lý hồ sơ (canManageOperationRecordClient()). Chỉ mở
// khoá khi estimateStatus === 'APPROVED' (đúng yêu cầu "sau khi giai đoạn dự toán hoàn thành").
// ==========================================
function operationSourceType(kind) { return kind === 'operationStoreOpenings' ? 'OPERATION_STORE_OPENING' : 'OPERATION_REPAIR'; }
function getOperationWorkItemsForRecord(kind, id) {
  const sourceType = operationSourceType(kind);
  return (DB.operationWorkItems || []).filter(w => w.sourceType === sourceType && w.sourceId === id);
}
function getOperationExecutionPeriodsForRecord(kind, id) {
  const sourceType = operationSourceType(kind);
  return (DB.operationExecutionPeriods || []).filter(p => p.sourceType === sourceType && p.sourceId === id);
}
function operationWorkItemStatusBadge(status) {
  const map = {
    CHUA_BAT_DAU: '<span class="px-2 py-0.5 bg-gray-100 text-gray-700 rounded font-bold text-xs">⬜ Chưa bắt đầu</span>',
    DANG_THUC_HIEN: '<span class="px-2 py-0.5 bg-blue-100 text-blue-800 rounded font-bold text-xs">🔄 Đang thực hiện</span>',
    DANG_NGHIEM_THU: '<span class="px-2 py-0.5 bg-amber-100 text-amber-800 rounded font-bold text-xs">⏳ Đang nghiệm thu</span>',
    DA_NGHIEM_THU: '<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-bold text-xs">✅ Đã nghiệm thu</span>'
  };
  return map[status] || escapeHtml(status || '');
}
// Mirror ĐÚNG lib/recordActions.js computeParentWorkItemStatus() — chạy phía client ngay sau khi 1 công
// việc lá đổi trạng thái để cây cập nhật tức thì, không cần round-trip GET /api/data lại toàn bộ. 3 mốc
// cascade — xem chú thích đầy đủ ở bản server (LƯU Ý BẢO TRÌ, 2 bản độc lập, phải sửa đồng thời).
function operationComputeParentWorkItemStatus(children) {
  if (!children.length) return 'CHUA_BAT_DAU';
  if (children.every(c => c.status === 'DA_NGHIEM_THU')) return 'DA_NGHIEM_THU';
  if (children.every(c => c.status === 'DA_NGHIEM_THU' || c.status === 'DANG_NGHIEM_THU')) return 'DANG_NGHIEM_THU';
  if (children.some(c => c.status !== 'CHUA_BAT_DAU')) return 'DANG_THUC_HIEN';
  return 'CHUA_BAT_DAU';
}
function syncOperationWorkItemAncestorsClient(parentWorkItemId) {
  let currentParentId = parentWorkItemId;
  while (currentParentId != null) {
    const parent = DB.operationWorkItems.find(w => w.id === currentParentId);
    if (!parent) break;
    const children = DB.operationWorkItems.filter(w => w.parentWorkItemId === currentParentId);
    const newStatus = operationComputeParentWorkItemStatus(children);
    if (newStatus === parent.status) break;
    parent.status = newStatus;
    // Mirror routes/records.js syncOperationWorkItemAncestors() — completedAt cho cha cascade tự động.
    if (newStatus === 'DANG_NGHIEM_THU' && !parent.completedAt) parent.completedAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    currentParentId = parent.parentWorkItemId;
  }
}

function operationExecutionEligibleRows() {
  const rows = [
    ...(DB.operationStoreOpenings || []).filter(o => o.estimateStatus === 'APPROVED').map(o => ({ kind: 'operationStoreOpenings', item: o })),
    ...(DB.operationRepairs || []).filter(o => o.estimateStatus === 'APPROVED').map(o => ({ kind: 'operationRepairs', item: o }))
  ];
  // Mới nhất lên đầu (10/2026) — dùng chung cho cả renderOperationExecutionList()/renderOperationAcceptanceList(),
  // bọc {kind, item} nên so sánh trực tiếp thay vì sortByCreatedAtDesc() (chỉ đọc field cấp 1).
  rows.sort((a, b) => (new Date(b.item?.createdAt || 0) - new Date(a.item?.createdAt || 0)) || ((Number(b.item?.id) || 0) - (Number(a.item?.id) || 0)));
  return rows;
}
function operationWorkItemProgressSummary(kind, id) {
  const items = getOperationWorkItemsForRecord(kind, id);
  const total = items.length;
  const done = items.filter(w => w.status === 'DA_NGHIEM_THU').length;
  const pendingAcceptance = items.filter(w => w.status === 'DANG_NGHIEM_THU').length;
  return { total, done, pendingAcceptance };
}
// VHST-6: đếm số công việc "quá hạn hoàn thành" (2 trạng thái tách riêng — xem
// computeOperationWorkItemDeadlineStatus()) của 1 hồ sơ, dùng ở CẢ 2 màn danh sách sống (Quản Lý Công
// Việc/Quản Lý Nghiệm Thu) — cột "Quá Hạn" mới, cùng nguồn dữ liệu với renderOperationStoreReport().
function operationWorkItemDeadlineSummary(kind, id) {
  const items = getOperationWorkItemsForRecord(kind, id);
  let notStarted = 0, notFinished = 0;
  items.forEach(w => {
    const st = computeOperationWorkItemDeadlineStatus(w);
    if (st === 'QUA_HAN_CHUA_BAT_DAU') notStarted++;
    else if (st === 'QUA_HAN_CHUA_XONG') notFinished++;
  });
  return { notStarted, notFinished };
}
function operationWorkItemDeadlineSummaryCellHTML(kind, id) {
  const { notStarted, notFinished } = operationWorkItemDeadlineSummary(kind, id);
  if (!notStarted && !notFinished) return '<span class="text-gray-400 italic">-</span>';
  const parts = [];
  if (notStarted) parts.push(`<span class="inline-block px-1.5 py-0.5 bg-red-100 text-red-800 rounded font-bold text-[10px] mr-1">🔴 ${notStarted} chưa bắt đầu</span>`);
  if (notFinished) parts.push(`<span class="inline-block px-1.5 py-0.5 bg-orange-100 text-orange-800 rounded font-bold text-[10px]">🟠 ${notFinished} chưa hoàn thành</span>`);
  return parts.join('');
}

function renderOperationExecutionList() {
  const tbody = document.getElementById('operationExecutionTableBody');
  if (!tbody) return;
  const rows = operationExecutionEligibleRows();
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">Chưa có hồ sơ nào đã lưu xong Danh mục đầu tư.</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map(({ kind, item: o }) => {
    const meta = OPERATION_KIND_META[kind];
    const kindLabel = kind === 'operationStoreOpenings' ? 'Mở mới' : 'Sửa chữa';
    const { total, done } = operationWorkItemProgressSummary(kind, o.id);
    return `<tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-cyan-800">${escapeHtml(o.code)}</td>
      <td class="border p-2">${kindLabel}</td>
      <td class="border p-2">${escapeHtml(meta.titleField(o))}</td>
      <td class="border p-2">${escapeHtml(o.dept)}</td>
      <td class="border p-2">${total ? `${done}/${total} đã nghiệm thu` : 'Chưa có công việc'}</td>
      <td class="border p-2">${operationWorkItemDeadlineSummaryCellHTML(kind, o.id)}</td>
      <td class="border p-2 text-center"><button data-op="openOperationWorkItemModal" data-kind="${kind}" data-id="${o.id}" data-mode="EXECUTION" class="px-2.5 py-1 bg-emerald-600 text-white rounded text-xs hover:opacity-90 font-bold">🛠️ Quản Lý Công Việc</button></td>
    </tr>`;
  }).join('');
}
function renderOperationAcceptanceList() {
  const tbody = document.getElementById('operationAcceptanceTableBody');
  if (!tbody) return;
  const rows = operationExecutionEligibleRows();
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">Chưa có hồ sơ nào đã lưu xong Danh mục đầu tư.</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map(({ kind, item: o }) => {
    const meta = OPERATION_KIND_META[kind];
    const kindLabel = kind === 'operationStoreOpenings' ? 'Mở mới' : 'Sửa chữa';
    const { pendingAcceptance } = operationWorkItemProgressSummary(kind, o.id);
    return `<tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-cyan-800">${escapeHtml(o.code)}</td>
      <td class="border p-2">${kindLabel}</td>
      <td class="border p-2">${escapeHtml(meta.titleField(o))}</td>
      <td class="border p-2">${escapeHtml(o.dept)}</td>
      <td class="border p-2">${pendingAcceptance > 0 ? `<span class="font-bold text-amber-700">${pendingAcceptance} việc</span>` : '0 việc'}</td>
      <td class="border p-2">${operationWorkItemDeadlineSummaryCellHTML(kind, o.id)}</td>
      <td class="border p-2 text-center"><button data-op="openOperationWorkItemModal" data-kind="${kind}" data-id="${o.id}" data-mode="ACCEPTANCE" class="px-2.5 py-1 bg-amber-600 text-white rounded text-xs hover:opacity-90 font-bold">✅ Nghiệm Thu</button></td>
    </tr>`;
  }).join('');
}

// --- Modal cây công việc dùng chung (EXECUTION/ACCEPTANCE) ---
let currentWorkItemModalKind = null;
let currentWorkItemModalRecordId = null;
let currentWorkItemModalMode = null;
let currentWorkItemFormParentId = null;
let currentEditWorkItemId = null;

function openOperationWorkItemModal(kind, id, mode) {
  currentWorkItemModalKind = kind;
  currentWorkItemModalRecordId = id;
  currentWorkItemModalMode = mode;
  const meta = OPERATION_KIND_META[kind];
  const o = meta.list().find(x => x.id === id);
  if (!o) return;
  document.getElementById('operationWorkItemModalTitle').innerText = `${mode === 'EXECUTION' ? '🛠️ Thực hiện' : '✅ Nghiệm thu'}: ${meta.titleField(o)} (${o.code})`;
  document.getElementById('operationWorkItemModalSub').innerText = `Phòng ban: ${o.dept} | ${meta.subLabel}`;
  populateSystemUsersDatalist();
  renderOperationWorkItemModalBody();
  document.getElementById('operationWorkItemModal').classList.remove('hidden');
}
function closeOperationWorkItemModal() {
  document.getElementById('operationWorkItemModal').classList.add('hidden');
  currentWorkItemModalKind = null; currentWorkItemModalRecordId = null; currentWorkItemModalMode = null;
}

function renderOperationWorkItemModalBody() {
  const kind = currentWorkItemModalKind, id = currentWorkItemModalRecordId, mode = currentWorkItemModalMode;
  if (!kind) return;
  const items = getOperationWorkItemsForRecord(kind, id);
  const sourceRecord = OPERATION_KIND_META[kind].list().find(x => x.id === id);
  // Overhaul quyền Vận Hành > Siêu Thị: 4 quyền tách riêng cũ (operationEstimateCreate/
  // operationExecutionManage/operationAcceptanceManage/operationUseConfirm) + nhánh "Người Phụ Trách
  // (personInCharge) hồ sơ cũng sửa được" ĐỀU đã RÚT GỌN — giờ CHỈ MỘT gate "toàn quyền quản lý hồ sơ"
  // (canManageOperationRecordClient(), mirror ĐÚNG lib/createValidation.js canManageOperationRecord())
  // cho MỌI thao tác quản lý (tạo/sửa/xoá công việc, Xác Nhận Đưa Vào Sử Dụng...) — giữ 2 biến tên cũ
  // (canManageExecution/canManageAcceptance) để đỡ phải sửa lại toàn bộ buildOperationWorkItemRow(s)()
  // bên dưới, nay LUÔN cùng giá trị vì không còn tách theo giai đoạn nữa.
  const canManage = sourceRecord?.status !== 'CANCELLED' && canManageOperationRecordClient(currentUser, kind, sourceRecord); // hồ sơ đã huỷ thì chỉ xem
  const canManageExecution = canManage;
  const canManageAcceptance = canManage;
  // "✏️ Sửa" công việc — Mục 4 (RÚT GỌN): personInCharge KHÔNG còn tự động có quyền sửa nữa, CHỈ
  // canManage (đúng "còn những người khác chỉ có quyền thực hiện thao tác").
  const canEditWorkItems = canManage;

  // "Kỳ Thực Hiện" (Tạo Kỳ) đã BỎ HẲN khỏi màn Thực hiện/Lập công việc (yêu cầu người dùng) — box này
  // luôn ẩn từ nay, giữ lại phần tử DOM/lib/routes phía server chỉ để hồ sơ CŨ còn periodId/periodName
  // vẫn hiển thị đúng badge (xem buildOperationWorkItemRow()), không cần migrate dữ liệu cũ.
  document.getElementById('operationExecutionPeriodsBox').classList.add('hidden');
  const rootBox = document.getElementById('operationWorkItemCreateRootBox');
  if (mode === 'EXECUTION' && canManageExecution) {
    rootBox.innerHTML = `<div class="flex items-center flex-wrap gap-2">
      <button type="button" data-op="openOperationWorkItemFormModal" class="bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">➕ Thêm Công Việc Gốc</button>
      <a href="/api/operation/workitem-import-template" class="text-emerald-700 font-bold hover:underline text-xs">⬇️ Tải Mẫu Excel</a>
      <button type="button" data-op="exportOperationWorkItems" class="bg-gray-600 text-white px-2.5 py-1 rounded text-xs font-bold hover:bg-gray-700">📤 Xuất Excel</button>
      <label class="bg-white border px-2.5 py-1 rounded text-xs font-bold text-gray-700 cursor-pointer hover:bg-gray-50">📥 Nhập Excel (chỉ việc gốc)
        <input type="file" accept=".xlsx" data-op-change="onOperationWorkItemImportFileChange" class="hidden">
      </label>
    </div>
    <div id="operationWorkItemImportStatus" class="text-xs mt-1"></div>
    <!-- Xem trước + chọn dòng trước khi tạo (chống trùng lặp, đợt 10/2026) — mirror ĐÚNG khuôn
         #operationEstimateImportPreviewWrap: server chỉ đánh dấu duplicateInFile (không có sourceId cụ
         thể ở bước đọc file), client tự tính thêm duplicateExisting so với các công việc GỐC đang tải
         của ĐÚNG hồ sơ đang mở. -->
    <div id="operationWorkItemImportPreviewWrap" class="hidden border rounded max-h-56 overflow-y-auto mt-1">
      <table class="w-full text-xs">
        <thead class="bg-gray-100 sticky top-0">
          <tr>
            <th class="p-1 text-left w-10">Tạo</th>
            <th class="p-1 text-left">Tên Công Việc</th>
            <th class="p-1 text-left">Người Phụ Trách</th>
            <th class="p-1 text-left">Người Nghiệm Thu</th>
            <th class="p-1 text-left">Hạn</th>
            <th class="p-1 text-left">Giá Trị HĐ</th>
            <th class="p-1 text-left">Ghi Chú</th>
          </tr>
        </thead>
        <tbody id="operationWorkItemImportPreviewBody"></tbody>
      </table>
    </div>
    <button type="button" id="operationWorkItemImportConfirmBtn" data-op="confirmOperationWorkItemImport" class="hidden mt-1 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded text-xs font-bold">✅ Tạo Các Công Việc Được Chọn</button>`;
  } else {
    rootBox.innerHTML = '';
  }

  // Xác Nhận Đưa Vào Sử Dụng — mốc CẤP HỒ SƠ, tách khỏi "Đã nghiệm thu" từng việc/cây việc, xem
  // lib/recordActions.js confirmOperationUse(). Chỉ hiện ở tab Nghiệm thu, khi TOÀN BỘ cây công việc đã
  // "Đã nghiệm thu" — quyền RIÊNG (operationUseConfirm) đã RÚT GỌN, nay dùng CHUNG canManage.
  const useConfirmBox = document.getElementById('operationUseConfirmBox');
  const canConfirmUse = canManage;
  const allDone = items.length > 0 && items.every(w => w.status === 'DA_NGHIEM_THU');
  if (mode === 'ACCEPTANCE' && sourceRecord?.useConfirmStatus === 'CONFIRMED') {
    useConfirmBox.innerHTML = `<div class="bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold rounded p-2">✅ Đã đưa vào sử dụng — xác nhận bởi ${escapeHtml(sourceRecord.useConfirmByName || '')} lúc ${sourceRecord.useConfirmAt || ''}</div>`;
  } else if (mode === 'ACCEPTANCE' && canConfirmUse && allDone) {
    useConfirmBox.innerHTML = `<button type="button" data-op="confirmOperationUseAction" data-kind="${kind}" data-id="${id}" class="bg-indigo-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-indigo-700">🏁 Xác Nhận Đưa Vào Sử Dụng</button>`;
  } else if (mode === 'ACCEPTANCE' && canConfirmUse) {
    useConfirmBox.innerHTML = `<p class="text-xs text-gray-400 italic">Chưa đủ điều kiện xác nhận đưa vào sử dụng — cần toàn bộ công việc đã "Đã nghiệm thu".</p>`;
  } else {
    useConfirmBox.innerHTML = '';
  }

  // Phản hồi người dùng (lần 3): "🔗 Liên kết" đã hoạt động đúng (nút + modal, xem
  // openOperationWorkItemDependencyModal()) nhưng dễ bị bỏ sót giữa nhiều nút khác trên cùng 1 dòng, đặc
  // biệt khi hồ sơ chỉ có 1-2 công việc và người dùng không để ý dòng nào là "công việc lá" mới có nút này
  // (công việc CÓ con không có, xem gate !hasChildren ở buildOperationWorkItemRow()). Thêm hộp gợi ý cố
  // định phía trên bảng (chỉ hiện ở tab Thực hiện, nơi tạo liên kết) thay vì chỉ trông chờ người dùng tự
  // nhận ra nút nhỏ màu tím giữa hàng nút.
  document.getElementById('operationWorkItemDependencyHintBox').classList.toggle('hidden', mode !== 'EXECUTION' || !canEditWorkItems);

  const head = document.getElementById('operationWorkItemTableHead');
  // Mục D: thêm cột "Dự Kiến Nghiệm Thu" ở chế độ ACCEPTANCE (giữa Trạng Thái và Người Nghiệm Thu) —
  // colspan fallback đổi 5 -> 6 cho nhánh này.
  // Yêu cầu người dùng (11/2026): thêm 1 cột nhỏ hiện SỐ TIỀN ngay trong bảng (không cần mở modal mới
  // thấy). ĐỔI THIẾT KẾ (11/2026, phản hồi sau demo v29.18): cột này đổi thành "Giá Trị Đầu Tư" — Chi
  // Phí TỰ ĐỘNG lấy từ ĐÚNG hạng mục Danh Mục Đầu Tư sinh ra công việc này (qua estimateItemId, xem
  // investmentValueCell ở buildOperationWorkItemRow()) — KHÔNG còn hiện Giá Trị Hợp Đồng (nhập tay) ở
  // đây nữa, giá trị đó CHỈ còn xem/sửa trong modal "💰" (đã bỏ field Giá Trị Đầu Tư khỏi modal, xem
  // openOperationWorkItemContractModal()). Colspan fallback đổi 5 -> 6 cho nhánh EXECUTION theo cột mới.
  head.innerHTML = mode === 'EXECUTION'
    ? `<tr class="bg-gray-100 text-left text-gray-700"><th class="border p-2">Tên Công Việc</th><th class="border p-2">Người Phụ Trách</th><th class="border p-2">Hạn</th><th class="border p-2">Trạng Thái</th><th class="border p-2 text-right">Giá Trị Đầu Tư</th><th class="border p-2 text-center">Thao Tác</th></tr>`
    : `<tr class="bg-gray-100 text-left text-gray-700"><th class="border p-2">Tên Công Việc</th><th class="border p-2">Người Phụ Trách</th><th class="border p-2">Trạng Thái</th><th class="border p-2">Dự Kiến Nghiệm Thu</th><th class="border p-2">Người Nghiệm Thu</th><th class="border p-2 text-center">Xác Nhận Nghiệm Thu</th></tr>`;

  const body = document.getElementById('operationWorkItemTableBody');
  const colspan = 6;
  const rows = buildOperationWorkItemRows(items, null, 0, mode, canManageExecution, canManageAcceptance, canEditWorkItems, sourceRecord);
  body.innerHTML = rows || `<tr><td colspan="${colspan}" class="text-center p-6 text-gray-500 italic">Chưa có công việc nào.</td></tr>`;
}

// "Kỳ Thực Hiện" (Tạo Kỳ) đã BỎ HẲN khỏi màn Thực hiện/Lập công việc (yêu cầu người dùng) — các hàm
// render/tạo/bắt-đầu-kỳ TRƯỚC ĐÂY từng ở đây (renderOperationExecutionPeriodsBox()/
// toggleOperationExecutionPeriodCreateForm()/submitOperationExecutionPeriod()/
// startOperationExecutionPeriodAction()) đã xoá — không còn lối vào UI nào tạo mới
// operationExecutionPeriods nữa. Server (lib/createValidation.js/routes/records.js) + collection
// operationExecutionPeriods GIỮ NGUYÊN để hồ sơ CŨ còn periodId/periodName vẫn hiển thị đúng badge (xem
// buildOperationWorkItemRow()) — không cần/không nên migrate dữ liệu cũ.
async function confirmOperationUseAction(kind, id) {
  if (!confirm('Xác nhận đưa hồ sơ này vào sử dụng? Thao tác này không thể hoàn tác.')) return;
  let result;
  try {
    result = await callRecordAction(kind, id, 'confirm-use', {});
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const list = OPERATION_KIND_META[kind].list();
  const idx = list.findIndex(x => x.id === id);
  if (idx !== -1) list[idx] = result.item;
  renderOperationWorkItemModalBody();
  alert('✅ Đã xác nhận đưa vào sử dụng!');
}
function buildOperationWorkItemRows(items, parentId, depth, mode, canManageExecution, canManageAcceptance, canEditWorkItems, sourceRecord) {
  // LỖI ĐÃ VÁ (10/2026, cùng đợt): localeCompare trên chuỗi "hh:mm:ss dd/mm/yyyy" so GIỜ trước NGÀY, sai
  // thứ tự — parse đúng bằng parseVNDateTime() (mirror sortByCreatedAtDesc() ở core.js, đổi dấu vì đây
  // là thứ tự TĂNG DẦN/cũ trước, không phải mới nhất lên đầu).
  const children = items.filter(w => w.parentWorkItemId === parentId).sort((a, b) => {
    const ta = a.createdAt ? ((parseVNDateTime(a.createdAt) || new Date(a.createdAt)).getTime() || 0) : 0;
    const tb = b.createdAt ? ((parseVNDateTime(b.createdAt) || new Date(b.createdAt)).getTime() || 0) : 0;
    return ta - tb;
  });
  let html = '';
  children.forEach(w => {
    const hasChildren = items.some(x => x.parentWorkItemId === w.id);
    // items (VHST-5) — truyền thêm toàn bộ danh sách công việc cùng hồ sơ để buildOperationWorkItemRow()
    // tự tra tên/trạng thái các công việc trong w.dependsOnWorkItemIds[] (hiện "🔗 Phụ thuộc: ..." + chặn
    // nút "🔄 Cập Nhật Tiến Độ" khi còn công việc liên kết chưa nghiệm thu xong).
    html += buildOperationWorkItemRow(w, depth, hasChildren, mode, canManageExecution, canManageAcceptance, canEditWorkItems, items, sourceRecord);
    html += buildOperationWorkItemRows(items, w.id, depth + 1, mode, canManageExecution, canManageAcceptance, canEditWorkItems, sourceRecord);
  });
  return html;
}

// Mục D: tính ngày dự kiến nghiệm thu — CLIENT-ONLY (không lưu field riêng, chỉ để NHẮC, không tự động
// chuyển trạng thái/không cron job). null nếu chưa completedAt; = completedAt nếu IMMEDIATE;
// = completedAt + acceptanceDelayDays ngày nếu DELAYED. completedAt lưu dạng chuỗi vi-VN
// (toLocaleString('vi-VN'), xem nowVN() ở lib/recordActions.js) — dùng parseVNDateTime() có sẵn, KHÔNG
// dùng new Date(str) trực tiếp (không parse tin cậy được định dạng này).
function computeOperationWorkItemExpectedAcceptanceDate(w) {
  if (!w?.completedAt) return null;
  const base = parseVNDateTime(w.completedAt);
  if (!base) return null;
  if (w.acceptanceMode === 'DELAYED' && Number(w.acceptanceDelayDays) > 0) {
    base.setDate(base.getDate() + Number(w.acceptanceDelayDays));
  }
  return base;
}

// Parse "YYYY-MM-DD" (<input type="date">) thành Date NỬA ĐÊM GIỜ ĐỊA PHƯƠNG — bản sao client-side của
// parseISODateOnly() ở lib/recordActions.js (LƯU Ý BẢO TRÌ, 2 bản độc lập, phải sửa đồng thời).
function parseISODateOnly(str) {
  if (!str || typeof str !== 'string') return null;
  const m = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}

// Cảnh báo THỤ ĐỘNG "quá hạn cập nhật tiến độ" (VHST-4: "có thể đặt tần suất yêu cầu cập nhật tiến độ") —
// tính-lúc-render, KHÔNG cron job/không nhắc chủ động — bản sao client-side của
// computeOperationWorkItemProgressUpdateOverdueDays() ở lib/recordActions.js (LƯU Ý BẢO TRÌ, 2 bản độc
// lập, phải sửa đồng thời). Trả về SỐ NGÀY đã trễ nếu quá hạn, null nếu không.
function computeOperationWorkItemProgressUpdateOverdueDays(w, hasChildren) {
  if (hasChildren) return null;
  if (!w || w.status === 'DA_NGHIEM_THU') return null;
  const freq = Number(w.progressUpdateFrequencyDays);
  if (!Number.isFinite(freq) || freq <= 0) return null;
  const start = parseISODateOnly(w.startDate);
  if (!start) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (start.getTime() > today.getTime()) return null;
  let lastUpdate = null;
  for (const h of (w.history || [])) {
    if (!h || typeof h.action !== 'string' || !h.action.startsWith('STATUS_') || !h.time) continue;
    const t = parseVNDateTime(h.time);
    if (t && (!lastUpdate || t.getTime() > lastUpdate.getTime())) lastUpdate = t;
  }
  const baseline = lastUpdate ? new Date(lastUpdate.getFullYear(), lastUpdate.getMonth(), lastUpdate.getDate()) : start;
  const elapsedDays = Math.floor((today.getTime() - baseline.getTime()) / 86400000);
  return elapsedDays >= freq ? elapsedDays : null;
}

// VHST-6: trạng thái "quá hạn hoàn thành" — bản sao client-side của computeOperationWorkItemDeadlineStatus()
// ở lib/recordActions.js (LƯU Ý BẢO TRÌ, 2 bản độc lập, phải sửa đồng thời) — xem chú thích đầy đủ ở đó.
// Dùng CHUNG cho renderOperationStoreReport() (thống kê theo 4 trạng thái) LẪN buildOperationWorkItemRow()
// (badge từng dòng ở 2 màn Quản Lý Công Việc/Quản Lý Nghiệm Thu) — ĐÚNG 1 nguồn sự thật, không lệch nhau.
function computeOperationWorkItemDeadlineStatus(w) {
  if (!w) return 'DUNG_TIEN_DO';
  if (w.status === 'DA_NGHIEM_THU') return 'HOAN_THANH';
  const deadline = parseISODateOnly(w.deadline);
  if (!deadline) return 'DUNG_TIEN_DO';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (deadline.getTime() >= today.getTime()) return 'DUNG_TIEN_DO';
  return w.status === 'CHUA_BAT_DAU' ? 'QUA_HAN_CHUA_BAT_DAU' : 'QUA_HAN_CHUA_XONG';
}
const OPERATION_WORK_ITEM_DEADLINE_STATUS_BADGE = {
  QUA_HAN_CHUA_BAT_DAU: '<span class="inline-block px-1.5 py-0.5 bg-red-100 text-red-800 rounded font-bold text-[10px]">🔴 Quá hạn — Chưa bắt đầu</span>',
  QUA_HAN_CHUA_XONG: '<span class="inline-block px-1.5 py-0.5 bg-orange-100 text-orange-800 rounded font-bold text-[10px]">🟠 Quá hạn — Chưa hoàn thành</span>'
};
// Badge hiển thị ở 2 màn sống (Quản Lý Công Việc/Quản Lý Nghiệm Thu) — CHỈ hiện khi thật sự quá hạn
// (HOAN_THANH/DUNG_TIEN_DO trả về rỗng, không cần thêm badge "đúng tiến độ" gây rối màn danh sách vốn đã
// có statusCell riêng thể hiện trạng thái công việc).
function operationWorkItemDeadlineBadge(w) {
  const st = computeOperationWorkItemDeadlineStatus(w);
  return OPERATION_WORK_ITEM_DEADLINE_STATUS_BADGE[st] || '';
}

function buildOperationWorkItemRow(w, depth, hasChildren, mode, canManageExecution, canManageAcceptance, canEditWorkItems, items, sourceRecord) {
  const indent = '&nbsp;'.repeat(depth * 4) + (depth > 0 ? '↳ ' : '');
  const periodLabel = (depth === 0 && w.periodName) ? `<div class="text-[10px] text-indigo-500">📅 ${escapeHtml(w.periodName)}</div>` : '';
  // VHST-4: badge "quá hạn cập nhật tiến độ" — dựng ở nameCell (dùng CHUNG cả EXECUTION lẫn ACCEPTANCE
  // mode bên dưới) nên hiện đúng "mọi nơi công việc này được hiển thị" mà không cần lặp lại logic.
  const progressOverdueDays = computeOperationWorkItemProgressUpdateOverdueDays(w, hasChildren);
  const progressOverdueBadge = progressOverdueDays != null
    ? `<div class="mt-0.5"><span class="inline-block px-1.5 py-0.5 bg-red-100 text-red-800 rounded font-bold text-[10px]">⚠️ Quá hạn cập nhật tiến độ — ${progressOverdueDays} ngày</span></div>` : '';
  // VHST-5: "🔗 Phụ thuộc: ..." — CHỈ hiện cho công việc LÁ (mirror progressOverdueBadge/badge quá hạn ở
  // trên, dependsOnWorkItemIds cũng CHỈ áp dụng công việc lá — item vừa có thêm con thì field này coi như
  // "không còn hiệu lực" dù dữ liệu thô có thể còn sót giá trị CŨ chưa được dọn tới lần sửa/liên kết kế
  // tiếp, xem chú thích lazy-cleanup ở resolveOperationWorkItemDependencyIds(), lib/recordActions.js).
  const dependsOnIds = (!hasChildren && Array.isArray(w.dependsOnWorkItemIds)) ? w.dependsOnWorkItemIds : [];
  const dependencyNames = dependsOnIds.map(id => (items || []).find(x => x.id === id)?.title).filter(Boolean);
  const dependencyLabel = dependencyNames.length
    ? `<div class="mt-0.5 text-[10px] text-purple-600">🔗 Phụ thuộc: ${escapeHtml(dependencyNames.join(', '))}</div>` : '';
  // VHST-6: badge "quá hạn hoàn thành" (deadline) — dựng ở nameCell CÙNG chỗ progressOverdueBadge (VHST-4,
  // quá hạn CẬP NHẬT TIẾN ĐỘ, khái niệm khác) nên hiện đúng "mọi nơi công việc này được hiển thị" — cả
  // EXECUTION lẫn ACCEPTANCE mode dùng chung 1 nameCell, không cần lặp lại logic ở 2 nhánh return riêng.
  const deadlineStatusBadge = operationWorkItemDeadlineBadge(w);
  const deadlineStatusBadgeHTML = deadlineStatusBadge ? `<div class="mt-0.5">${deadlineStatusBadge}</div>` : '';
  const nameCell = `<td class="border p-2">${indent}${escapeHtml(w.title)}${periodLabel}${w.description ? `<div class="text-[10px] text-gray-400">${escapeHtml(w.description)}</div>` : ''}${progressOverdueBadge}${deadlineStatusBadgeHTML}${dependencyLabel}</td>`;
  // Nhiều người phụ trách (Mục E) — nối tên bằng dấu phẩy.
  const assigneeNames = Array.isArray(w.assignedToName) ? w.assignedToName.filter(Boolean) : (w.assignedToName ? [w.assignedToName] : []);
  const assigneeCell = `<td class="border p-2">${escapeHtml(assigneeNames.join(', ') || 'Chưa gán')}</td>`;

  if (mode === 'EXECUTION') {
    const deadlineCell = `<td class="border p-2">${w.deadline ? new Date(w.deadline).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''}</td>`;
    const statusCell = `<td class="border p-2">${operationWorkItemStatusBadge(w.status)}</td>`;
    // Yêu cầu người dùng (11/2026): hiện số tiền Giá Trị Hợp Đồng (w.contractValue, nhập qua modal "💰")
    // ngay trong bảng — chỉ hiển thị, không sửa được ở đây (vẫn phải bấm "💰" để sửa, giữ đúng chỗ gộp
    // 3 thông tin đã chốt ở C2: Giá Trị Đầu Tư link tự động + Giá Trị Hợp Đồng + tệp đính kèm).
    // ĐỔI THIẾT KẾ (11/2026, phản hồi người dùng sau khi thấy demo): cột này hiện "Giá Trị Đầu Tư" TỰ
    // ĐỘNG (Chi Phí của ĐÚNG hạng mục Danh Mục Đầu Tư mà công việc này sinh ra, tra qua w.estimateItemId)
    // — KHÔNG còn hiện w.contractValue (giá trị hợp đồng nhập tay, nay CHỈ còn xem/sửa trong modal "💰").
    // Công việc tạo TAY (không qua Danh Mục Đầu Tư, estimateItemId rỗng) không có gì để tự động lấy —
    // hiện "—", không suy luận/đoán số liệu.
    const linkedEstimateItem = w.estimateItemId != null ? (sourceRecord?.estimateItems || []).find(it => it.id === w.estimateItemId) : null;
    // LỖI ĐÃ VÁ (11/2026, phản hồi người dùng — "ở thực hiện khi tạo 1 cv sẽ ko có link từ danh mục đầu
    // tư tôi cần sửa và nhập được giá trị đầu tư ở mục thực hiện này"): công việc KHÔNG liên kết Danh Mục
    // Đầu Tư trước đây LUÔN hiện "—" ở cột này dù người dùng ĐÃ nhập Giá Trị Hợp Đồng qua nút "💰" (field
    // nhập tay vốn đã tồn tại sẵn — updateOperationWorkItemContract() — chỉ là KHÔNG hiện lại ở đây).
    // Giờ nếu chưa liên kết nhưng ĐÃ có w.contractValue (nhập qua 💰) thì hiện số đó thay vì gạch ngang vô
    // nghĩa, kèm nhãn nhỏ "(nhập tay qua 💰)" để không nhầm với số TỰ ĐỘNG lấy từ Danh Mục Đầu Tư — hành vi
    // công việc ĐÃ liên kết (nhánh linkedEstimateItem) giữ NGUYÊN 100% như cũ, không đụng gì.
    // "(X nhà thầu)" (11/2026, tính năng Nhiều Nhà Thầu) — chỉ thêm số đếm khi THẬT SỰ có từ 2 nhà thầu
    // trở lên (w.contractors[]); 0 hoặc 1 nhà thầu giữ nguyên nhãn cũ "(nhập tay qua 💰)" như trước, không
    // đổi gì cho đa số hồ sơ cũ/đơn giản chỉ có 1 giá trị duy nhất.
    const contractorCount = Array.isArray(w.contractors) ? w.contractors.length : 0;
    const contractSubLabel = contractorCount > 1 ? `(nhập tay qua 💰 — ${contractorCount} nhà thầu)` : '(nhập tay qua 💰)';
    // Cảnh báo mũi tên so Giá Trị Đầu Tư (dự toán) vs Giá Trị Hợp Đồng (thực tế) — MỚI (11/2026, phản hồi
    // người dùng kèm ảnh demo modal "💰": "nếu giá trị đầu tư lớn hơn/thấp hơn giá trị hợp đồng có nên có
    // cảnh báo kiểu mũi tên để biết cao hơn/thấp hơn không?"). Chỉ áp dụng cho công việc CÓ liên kết Danh
    // Mục Đầu Tư (linkedEstimateItem — có dự toán để so) VÀ đã nhập Giá Trị Hợp Đồng qua modal "💰" (vốn
    // VẪN nhập được cho công việc đã liên kết, chỉ là trước đây không hiện lại ở cột này — xem
    // buildBudgetVsActualBadge() khai báo ngay dưới cho logic dùng CHUNG với chân modal "💰").
    const budgetVsActualBadge = (linkedEstimateItem && w.contractValue > 0)
      ? buildBudgetVsActualBadge(linkedEstimateItem.amount || 0, w.contractValue) : '';
    const investmentValueCellBody = linkedEstimateItem
      ? `${escapeHtml(formatMoneyDisplay(linkedEstimateItem.amount || 0))}${budgetVsActualBadge ? `<div class="text-[9px] font-sans mt-0.5">${budgetVsActualBadge}</div>` : ''}`
      : (w.contractValue
        ? `<span class="text-emerald-700">${escapeHtml(formatMoneyDisplay(w.contractValue))}</span><div class="text-[9px] text-gray-400 font-sans">${contractSubLabel}</div>`
        : '<span class="text-gray-300">—</span>');
    const investmentValueCell = `<td class="border p-2 text-right font-mono">${investmentValueCellBody}</td>`;
    // "Toàn quyền" (canManageExecution) làm được mọi thao tác trên mọi việc; NGOÀI RA đúng người phụ
    // trách (assignedTo[], Mục E) được tự cập nhật tiến độ VIỆC CỦA MÌNH — không được thêm/xoá cây (vẫn
    // chỉ canManageExecution), khớp lib/recordActions.js updateOperationWorkItemProgress().
    const isAssignee = isWorkItemAssignee(w, currentUser.username);
    const isOwner = isAssignee && sourceRecord?.status !== 'CANCELLED';
    let actionHTML = '';
    // Mục E: nút "✏️ Sửa" gate theo canEditWorkItems (toàn quyền HOẶC Người Phụ Trách hồ sơ gốc) — "➕
    // Con" GIỮ NGUYÊN chỉ canManageExecution, đúng phạm vi hẹp đã chốt.
    if (canEditWorkItems && w.status !== 'DA_NGHIEM_THU') {
      actionHTML += `<button type="button" data-op="openOperationWorkItemEditModal" data-id="${w.id}" class="text-xs px-2 py-0.5 bg-gray-200 rounded font-bold hover:bg-gray-300 mr-1" title="Sửa công việc">✏️ Sửa</button>`;
    }
    // C3 (11/2026, yêu cầu QA "có chức năng xóa đối với Tên công việc có trạng thái Chưa bắt đầu") —
    // CHỈ hiện khi chính việc này còn "Chưa bắt đầu" (khớp điều kiện server deleteOperationWorkItem() đã
    // siết lại) — gate quyền cùng canEditWorkItems như nút "✏️ Sửa" ngay trên (toàn quyền quản lý hồ sơ).
    if (canEditWorkItems && w.status === 'CHUA_BAT_DAU') {
      actionHTML += `<button type="button" data-op="deleteOperationWorkItemClient" data-id="${w.id}" class="text-xs px-2 py-0.5 bg-red-100 text-red-700 border border-red-600 rounded font-bold hover:bg-red-200 mr-1" title="Xoá công việc">🗑️ Xoá</button>`;
    }
    if (canManageExecution && w.status !== 'DA_NGHIEM_THU') {
      actionHTML += `<button type="button" data-op="openOperationWorkItemFormModal" data-parent-id="${w.id}" class="text-xs px-2 py-0.5 bg-gray-200 rounded font-bold hover:bg-gray-300 mr-1" title="Thêm việc con">➕ Con</button>`;
    }
    // VHST-5: "🔗 Liên kết" — CHỈ công việc LÁ (mirror gate dependsOnWorkItemIds server-side, cùng bất
    // biến "chỉ áp dụng công việc lá" đã dùng cho Ngày bắt đầu/Tần suất), gate quyền canEditWorkItems
    // (mirror ĐÚNG lib/recordActions.js setOperationWorkItemDependencies() — assertCanManageOperationRecord(),
    // KHÔNG mở cho assignedTo/isOwner).
    if (canEditWorkItems && !hasChildren && w.status !== 'DA_NGHIEM_THU') {
      // Phản hồi người dùng (lần 3): đổi từ màu nhạt (bg-purple-100, dễ nhầm là nút đã bị vô hiệu hoá/mờ)
      // sang màu đậm (bg-purple-600 text-white) — cùng mức nổi bật với "🔄 Cập Nhật Tiến Độ" (bg-blue-600)
      // thay vì lẫn vào các nút xám nhạt khác trên cùng dòng.
      actionHTML += `<button type="button" data-op="openOperationWorkItemDependencyModal" data-id="${w.id}" class="text-xs px-2 py-0.5 bg-purple-600 text-white rounded font-bold hover:bg-purple-700 mr-1" title="Liên kết công việc phụ thuộc">🔗 Liên kết</button>`;
    }
    if (!hasChildren) {
      // Correction 3: MỌI công việc lá (cv con lẫn cv gốc không có con, ở MỌI cấp trong cây) đều có
      // nút "🔄 Cập Nhật Tiến Độ" — mirror #taskProgressModal của module Công Việc công ty (dropdown
      // trạng thái + ghi chú tuỳ chọn, xem openOperationWorkItemProgressModal()) — thay 2 nút nhỏ rời
      // rạc "▶ Bắt Đầu"/"📤 Nộp Nghiệm Thu" trước đây. Giữ THÊM 1 nút tắt "✅ Hoàn Thành" khi đang
      // DANG_THUC_HIEN, đúng yêu cầu "có nút cập nhật cv VÀ hoàn thành giống module cv".
      if (w.status !== 'DA_NGHIEM_THU' && (canManageExecution || isOwner)) {
        // VHST-5: cổng chặn "🔗 Liên kết" — công việc CHƯA bắt đầu (CHUA_BAT_DAU) còn công việc liên kết
        // (dependsOnWorkItemIds[]) CHƯA nghiệm thu xong (DA_NGHIEM_THU) thì chưa cho bấm "🔄 Cập Nhật
        // Tiến Độ" (đây chính là nút "Bắt Đầu" của công việc, xem openOperationWorkItemProgressModal() —
        // CHUA_BAT_DAU chỉ có đúng 1 lựa chọn "Bắt đầu thực hiện"). Đây CHỈ là UX MIRROR — server
        // (updateOperationWorkItemProgress()) mới THẬT SỰ chặn (400), phòng trường hợp danh sách hiển thị
        // ở client bị lệch dữ liệu (VD: 2 tab cùng mở, 1 tab vừa nghiệm thu xong việc liên kết).
        const blockingDeps = w.status === 'CHUA_BAT_DAU' && Array.isArray(w.dependsOnWorkItemIds) && w.dependsOnWorkItemIds.length
          ? w.dependsOnWorkItemIds.map(id => (items || []).find(x => x.id === id)).filter(dep => dep && dep.status !== 'DA_NGHIEM_THU')
          : [];
        if (w.status === 'DANG_NGHIEM_THU') {
          actionHTML += `<span class="text-xs text-gray-400 italic">Đang chờ nghiệm thu</span>`;
        } else if (blockingDeps.length) {
          actionHTML += `<div class="text-[10px] text-red-600 font-bold">⛔ Chưa thể bắt đầu — đang chờ: ${escapeHtml(blockingDeps.map(d => d.title).join(', '))}</div>`;
        } else {
          actionHTML += `<button type="button" data-op="openOperationWorkItemProgressModal" data-id="${w.id}" class="text-xs px-2 py-0.5 bg-blue-600 text-white rounded font-bold hover:bg-blue-700 mr-1">🔄 Cập Nhật Tiến Độ</button>`;
          if (w.status === 'DANG_THUC_HIEN') {
            actionHTML += `<button type="button" data-op="updateOperationWorkItemProgressAction" data-id="${w.id}" data-status="DANG_NGHIEM_THU" class="text-xs px-2 py-0.5 bg-amber-600 text-white rounded font-bold hover:bg-amber-700">✅ Hoàn Thành</button>`;
          }
        }
      }
    } else if (canManageExecution) {
      // Việc CHA (có con) không bao giờ tự tay bấm Hoàn Thành được — trạng thái LUÔN cascade tự động
      // theo con (computeParentWorkItemStatus/syncOperationWorkItemAncestors, mirror 409 chặn ở
      // updateOperationWorkItemProgress()). Trước đây LUÔN hiện đúng 1 câu "Tự cập nhật theo việc con"
      // dù cha đã tự hoàn thành xong hay chưa — không phân biệt được, giống như nút không bao giờ hiện.
      // Nay tách rõ 2 trạng thái: CÒN việc con chưa xong -> vẫn câu nhắc cũ (ẩn hẳn, không có gì bấm);
      // TẤT CẢ việc con đã nghiệm thu xong (cha đã tự cascade DA_NGHIEM_THU) -> hiện rõ đã hoàn thành,
      // đúng yêu cầu "sau khi tất cả cv con hoàn thành thì mục lớn mới hiện hoàn thành" (tự động, không
      // cần bấm gì thêm vì server luôn từ chối 409 thao tác tay trên việc cha có con).
      actionHTML += w.status === 'DA_NGHIEM_THU'
        ? `<span class="text-xs text-green-600 italic font-bold">✅ Đã tự động hoàn thành (theo việc con)</span>`
        : `<span class="text-xs text-gray-400 italic">Tự cập nhật theo việc con</span>`;
    }
    // Bug thật phát hiện lúc audit Nghiệm Thu (đợt sau cb5e2b4): TOÀN BỘ ghi chú "cập nhật tiến độ liên
    // tục" (w.history — STATUS_.../ACCEPTED/REQUEST_INFO, kể cả note bắt buộc nhập lúc "🔄 Bổ Sung") được
    // ghi vào DB nhưng KHÔNG CÓ NƠI NÀO hiển thị lại — khác hẳn module Công Việc (module-congviec.js
    // historyRows, dòng ~924/~1142) là bản mirror gốc của tính năng này. Vậy tính năng "cập nhật tiến độ
    // liên tục" vừa thêm ở cb5e2b4 thực chất vô nghĩa (ghi rồi không ai đọc lại được) và "🔄 Bổ Sung" bên
    // ACCEPTANCE nửa vời (lý do bắt buộc nhập nhưng người phụ trách không bao giờ thấy). Thêm nút "📜"
    // mirror ĐÚNG bảng lịch sử của Task (xem openOperationWorkItemHistoryModal() ngay dưới) — hiện ở MỌI
    // dòng (cả có/không con, cả 2 mode) vì ai mở được cây công việc này đều đã có quyền xem hồ sơ.
    // C2 (11/2026, yêu cầu QA "Giá trị đầu tư/Giá trị hợp đồng/Tệp đính kèm") — nút mở modal riêng
    // (openOperationWorkItemContractModal()). ĐỔI THIẾT KẾ (11/2026, phản hồi sau demo v29.18): "Giá
    // Trị Đầu Tư" chuyển ra cột riêng trong bảng (investmentValueCell, tự động), modal này giờ CHỈ còn
    // "Giá Trị Hợp Đồng" nhập tay + tệp đính kèm. Gate HIỆN nút: canEditWorkItems (toàn quyền) HOẶC
    // đúng người phụ trách (isOwner) — mirror ĐÚNG quyền server updateOperationWorkItemContract().
    // Hồ sơ đã đóng hoặc đã huỷ vẫn mở được, chỉ xem và tải tệp.
    if (canEditWorkItems || isAssignee || (sourceRecord?.status === 'CANCELLED' && canManageOperationRecordClient(currentUser, currentWorkItemModalKind, sourceRecord))) {
      actionHTML += ` <button type="button" data-op="openOperationWorkItemContractModal" data-id="${w.id}" class="text-xs px-1.5 py-0.5 bg-emerald-100 text-emerald-700 rounded font-bold hover:bg-emerald-200" title="Giá trị hợp đồng + tệp đính kèm">💰</button>`;
    }
    // "🔁 Giao Lại" (MỚI, 11/2026) — mở cho CẢ người phụ trách ĐANG được gán (isOwner) VÀ toàn quyền quản
    // lý hồ sơ (canEditWorkItems), mirror ĐÚNG gate server reassignOperationWorkItem() — xem chú thích đầy
    // đủ tại openOperationWorkItemReassignModal() ngay trên.
    if ((canEditWorkItems || isOwner) && w.status !== 'DA_NGHIEM_THU') {
      actionHTML += ` <button type="button" data-op="openOperationWorkItemReassignModal" data-id="${w.id}" class="text-xs px-1.5 py-0.5 bg-rose-100 text-rose-700 rounded font-bold hover:bg-rose-200" title="Giao lại cho người khác thực hiện">🔁 Giao Lại</button>`;
    }
    actionHTML += ` <button type="button" data-op="openOperationWorkItemHistoryModal" data-id="${w.id}" class="text-xs px-1.5 py-0.5 bg-gray-100 text-gray-500 rounded hover:bg-gray-200" title="Xem lịch sử ghi chú/xử lý">📜</button>`;
    // Đợt sửa lỗi (phản hồi người dùng, modal thu hẹp còn max-w-4xl): bọc actionHTML trong 1 hàng flex
    // wrap — trước đây các nút chỉ nối chuỗi trần (inline, mr-1) trong 1 <td>, dễ bị dồn cứng 1 hàng dài
    // tràn ngang (khó thấy hết nút, đặc biệt "🔗 Liên kết" — nút thứ 3/5) khi cột "Thao Tác" hẹp lại. flex
    // flex-wrap cho phép các nút tự xuống hàng gọn gàng thay vì bị cắt/phải cuộn ngang mới thấy hết.
    return `<tr class="hover:bg-gray-50 border-b">${nameCell}${assigneeCell}${deadlineCell}${statusCell}${investmentValueCell}<td class="border p-2 text-center"><div class="flex flex-wrap items-center justify-center gap-1">${actionHTML}</div></td></tr>`;
  }

  // ACCEPTANCE mode
  const statusCell = `<td class="border p-2">${operationWorkItemStatusBadge(w.status)}</td>`;
  // Mục D: "Dự Kiến Nghiệm Thu" — CHỈ hiện khi status DANG_NGHIEM_THU/DA_NGHIEM_THU (có completedAt).
  // Badge cam cảnh báo nếu ngày dự kiến đã qua mà việc vẫn còn DANG_NGHIEM_THU (chỉ nhắc, không tự động
  // chuyển trạng thái).
  let expectedCellContent = '';
  if (w.status === 'DANG_NGHIEM_THU' || w.status === 'DA_NGHIEM_THU') {
    const expected = computeOperationWorkItemExpectedAcceptanceDate(w);
    if (expected) {
      const isOverdue = w.status === 'DANG_NGHIEM_THU' && expected.getTime() < Date.now();
      expectedCellContent = `${expected.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })}${isOverdue ? ' <span class="px-1.5 py-0.5 bg-orange-100 text-orange-800 rounded font-bold text-[10px]">⚠️ Quá hạn</span>' : ''}`;
    }
  }
  const expectedAcceptanceCell = `<td class="border p-2">${expectedCellContent}</td>`;
  const acceptorCell = `<td class="border p-2">${escapeHtml(w.acceptedByName || '-')}${(!w.acceptedByName && w.acceptorName) ? `<div class="text-[10px] text-gray-400">Chỉ định: ${escapeHtml(w.acceptorName)}</div>` : ''}</td>`;
  // "Toàn quyền" (canManageAcceptance) nghiệm thu được mọi việc; NGOÀI RA đúng người được CHỈ ĐỊNH
  // (acceptorUsername) mới nghiệm thu/bổ sung được việc đó — khớp acceptOperationWorkItem() ở server.
  const isDesignatedAcceptor = sourceRecord?.status !== 'CANCELLED' && !!(currentUser.username && w.acceptorUsername && w.acceptorUsername === currentUser.username);
  let actionHTML = '<span class="text-xs text-gray-400 italic">—</span>';
  // Việc có con (không phải lá) KHÔNG được nghiệm thu trực tiếp bằng tay — mirror đúng chặn 409 ở
  // server (acceptOperationWorkItem(), lib/recordActions.js) và mirror pattern EXECUTION-mode ở trên
  // (nhánh !hasChildren): cha tự động DA_NGHIEM_THU khi TẤT CẢ con đã nghiệm thu xong (cascade tự động
  // qua computeParentWorkItemStatus/syncOperationWorkItemAncestors vẫn hoạt động bình thường, chỉ chặn
  // click tay trực tiếp trên việc cha).
  if (hasChildren) {
    if (canManageAcceptance || isDesignatedAcceptor) {
      // Cùng đợt sửa với EXECUTION-mode ở trên: phân biệt "còn con chưa nghiệm thu xong" (câu nhắc cũ)
      // với "cha đã tự cascade DA_NGHIEM_THU vì TẤT CẢ con đã nghiệm thu xong" (hiện rõ đã hoàn thành) —
      // trước đây LUÔN hiện đúng 1 câu bất kể cha đã tự hoàn thành hay chưa.
      actionHTML = w.status === 'DA_NGHIEM_THU'
        ? '<span class="text-xs text-green-600 italic font-bold">✅ Đã tự động hoàn thành nghiệm thu (theo việc con)</span>'
        : '<span class="text-xs text-gray-400 italic">Tự cập nhật theo việc con</span>';
    }
  } else if ((canManageAcceptance || isDesignatedAcceptor) && w.status === 'DANG_NGHIEM_THU') {
    // Người làm không tự nghiệm thu việc của mình (khớp acceptOperationWorkItem() ở server).
    const isDoer = isWorkItemAssignee(w, currentUser.username) || (w.doers || []).includes(currentUser.username);
    actionHTML = isDoer ? '<span class="text-xs text-amber-700 italic">Bạn là người thực hiện, cần người khác nghiệm thu</span>' : `<button type="button" data-op="openOperationAcceptanceActionModal" data-id="${w.id}" data-action="ACCEPT" class="text-xs px-2 py-0.5 bg-green-600 text-white rounded font-bold hover:bg-green-700 mr-1">✅ Nghiệm Thu</button>
      <button type="button" data-op="openOperationAcceptanceActionModal" data-id="${w.id}" data-action="REQUEST_INFO" class="text-xs px-2 py-0.5 bg-amber-500 text-white rounded font-bold hover:bg-amber-600">🔄 Bổ Sung</button>`;
  }
  // Cùng bug/cùng nút "📜" với nhánh EXECUTION ở trên — xem chú thích đầy đủ tại đó. Riêng ACCEPTANCE:
  // đây là NƠI DUY NHẤT xem lại được lý do "🔄 Bổ Sung" đã yêu cầu (item.acceptanceNote/history) — trước
  // bản sửa này, lý do bắt buộc nhập ở modal operationAcceptanceActionModal biến mất ngay sau khi lưu.
  actionHTML += ` <button type="button" data-op="openOperationWorkItemHistoryModal" data-id="${w.id}" class="text-xs px-1.5 py-0.5 bg-gray-100 text-gray-500 rounded hover:bg-gray-200" title="Xem lịch sử ghi chú/xử lý">📜</button>`;
  // Cùng lý do wrap flex flex-wrap ở nhánh EXECUTION phía trên.
  return `<tr class="hover:bg-gray-50 border-b">${nameCell}${assigneeCell}${statusCell}${expectedAcceptanceCell}${acceptorCell}<td class="border p-2 text-center"><div class="flex flex-wrap items-center justify-center gap-1">${actionHTML}</div></td></tr>`;
}

// --- Modal "📜 Lịch Sử" 1 công việc Vận Hành — mirror ĐÚNG bảng lịch sử của module Công Việc
// (module-congviec.js, cột Hành động/Người thực hiện/Thời gian/Ghi chú) — item.history đã ghi đủ mọi mốc
// (CREATED/EDITED/STATUS_.../ACCEPTED/REQUEST_INFO, kể cả entry "system" lúc cascade tự động ở
// syncOperationWorkItemAncestors()) nhưng trước bản sửa này KHÔNG có nơi nào đọc lại được — xem chú thích
// đầy đủ ở buildOperationWorkItemRow() (nhánh EXECUTION) phía trên.
const OWI_HISTORY_LABEL = {
  CREATED: 'Tạo công việc', EDITED: 'Sửa thông tin', DEPENDENCIES_EDITED: 'Sửa liên kết', REASSIGNED: 'Giao lại', CONTRACT_UPDATED: 'Sửa giá trị hợp đồng',
  ACCEPTED: 'Nghiệm thu', REQUEST_INFO: 'Yêu cầu bổ sung', STATUS_CHUA_BAT_DAU: 'Chưa bắt đầu', STATUS_DANG_THUC_HIEN: 'Đang thực hiện',
  STATUS_DANG_NGHIEM_THU: 'Gửi nghiệm thu', STATUS_DA_NGHIEM_THU: 'Đã nghiệm thu'
};
function openOperationWorkItemHistoryModal(id) {
  const w = (DB.operationWorkItems || []).find(x => x.id === id);
  if (!w) return;
  document.getElementById('operationWorkItemHistoryModalTitle').innerText = `📜 Lịch sử: ${w.title}`;
  const rows = (w.history || []).map(h => `
    <tr>
      <td class="border p-1.5">${escapeHtml(OWI_HISTORY_LABEL[h.action] || h.action)}</td>
      <td class="border p-1.5">${escapeHtml(h.byName || h.by || '')}</td>
      <td class="border p-1.5">${escapeHtml(h.time || '')}</td>
      <td class="border p-1.5">${escapeHtml(h.note || '')}</td>
    </tr>
  `).join('') || `<tr><td colspan="4" class="border p-2 text-center text-gray-400 italic">Chưa có lịch sử xử lý</td></tr>`;
  document.getElementById('operationWorkItemHistoryModalBody').innerHTML = rows;
  document.getElementById('operationWorkItemHistoryModal').classList.remove('hidden');
}
function closeOperationWorkItemHistoryModal() {
  document.getElementById('operationWorkItemHistoryModal').classList.add('hidden');
}

// C2 (11/2026, yêu cầu QA "Giá trị đầu tư/Giá trị hợp đồng/Tệp đính kèm") — modal riêng, mirror ĐÚNG
// khuôn openEditOperationRepairModal()/onEditVrFileAttachmentChange() (A3) cho phần tải nhiều tệp.
// ĐỔI THIẾT KẾ (11/2026, phản hồi người dùng sau demo v29.18): field "Giá Trị Đầu Tư" (read-only, tự
// động) từng nằm ở ĐÂY đã BỊ BỎ — lý do: nó lấy sourceRecord.estimateTotalAmount (TỔNG CẢ hồ sơ, giống
// nhau ở mọi công việc) thay vì Chi Phí ĐÚNG của riêng công việc đó, SAI theo đúng nghĩa (người dùng
// phát hiện qua demo thật). Giá trị này giờ hiện ĐÚNG (link qua estimateItemId) ở 1 cột riêng trong
// bảng #operationWorkItemTableBody (xem investmentValueCell ở buildOperationWorkItemRow()) — modal
// này giờ CHỈ còn "Giá Trị Hợp Đồng" (nhập tay) + tệp đính kèm, không có field tự động nào nữa.
// ĐỔI THIẾT KẾ LẦN 2 (11/2026, phản hồi người dùng kèm ảnh demo tự vẽ tay — "khi người ta nhập giá trị
// thực tế hợp đồng ấy thì người ta phải thuê nhiều nhà thầu... có thể tạo ra nhiều nhà cung cấp để tôi
// nhập các giá trị khác nhau được không?"): owiContractors[] thay cho owiContractPendingAttachments (1
// danh sách tệp DÙNG CHUNG) — mỗi phần tử {name, value, attachments[]} là 1 nhà thầu RIÊNG, mỗi nhà thầu
// có giá trị hợp đồng + tối đa 10 tệp đính kèm CỦA RIÊNG mình. Server (updateOperationWorkItemContract(),
// lib/recordActions.js) vẫn tự tính lại item.contractValue = TỔNG mọi nhà thầu + item.contractAttachments
// = GỘP tệp mọi nhà thầu — 2 field cũ này giữ nguyên nên cột "Giá Trị Đầu Tư" (investmentValueCell) và
// xuất Excel không cần sửa gì.
let owiContractors = [];
let owiContractAttachmentUploading = false;
// Giá Trị Đầu Tư (dự toán, tự động theo Danh Mục Đầu Tư) để so sánh với Tổng Giá Trị Hợp Đồng (thực tế,
// nhập tay) — MỚI (11/2026, phản hồi người dùng kèm ảnh demo modal: "nếu giá trị đầu tư lớn hơn/thấp hơn
// giá trị hợp đồng có nên có cảnh báo kiểu mũi tên để biết cao hơn/thấp hơn không?"). null = công việc
// tạo tay, KHÔNG liên kết Danh Mục Đầu Tư -> không có cơ sở so sánh, ẩn hẳn phần này (xem
// updateOwiContractTotalDisplay()). Đặt lại mỗi lần mở modal ở openOperationWorkItemContractModal().
let owiContractBudgetAmount = null;
// buildBudgetVsActualBadge(budget, actual) -> HTML cảnh báo mũi tên dùng CHUNG cho cả modal "💰" (chân
// modal, so TỔNG mọi nhà thầu) VÀ cột "Giá Trị Đầu Tư" trong bảng #operationWorkItemTableBody (xem
// investmentValueCell ở buildOperationWorkItemRow()) — 1 nơi tính toán duy nhất, tránh lệch logic giữa 2
// chỗ hiện. Chỉ hiện khi CẢ 2 giá trị > 0 (budget=0 không có ý nghĩa so sánh — bỏ qua, không chia 0).
function buildBudgetVsActualBadge(budget, actual) {
  if (!(budget > 0) || !(actual > 0)) return '';
  const diff = actual - budget;
  const absDiffText = escapeHtml(formatMoneyDisplay(Math.abs(diff)));
  if (diff === 0) {
    return `<span class="inline-flex items-center gap-0.5 text-gray-500" title="Giá trị hợp đồng thực tế đúng bằng Giá Trị Đầu Tư dự toán">= Đúng dự toán</span>`;
  }
  const over = diff > 0;
  const pct = (Math.abs(diff) / budget * 100).toFixed(1);
  const colorClass = over ? 'text-red-600' : 'text-emerald-600';
  const arrow = over ? '▲' : '▼';
  const word = over ? 'Vượt dự toán' : 'Thấp hơn dự toán';
  const tip = `Giá trị hợp đồng thực tế (${escapeHtml(formatMoneyDisplay(actual))}) ${over ? 'CAO HƠN' : 'THẤP HƠN'} Giá Trị Đầu Tư dự toán (${escapeHtml(formatMoneyDisplay(budget))}) — chênh lệch ${absDiffText} (${pct}%)`;
  return `<span class="inline-flex items-center gap-0.5 ${colorClass} font-bold" title="${tip}">${arrow} ${word} ${absDiffText}</span>`;
}
function openOperationWorkItemContractModal(id) {
  const w = (DB.operationWorkItems || []).find(x => x.id === id);
  if (!w) return;
  document.getElementById('owiContractId').value = id;
  document.getElementById('owiContractTitle').innerText = `💰 Giá trị hợp đồng: ${w.title}`;
  const linkedSourceRecord = operationWorkItemSourceRecord(operationKindFromSourceType(w.sourceType), w.sourceId);
  const linkedEstimateItem = w.estimateItemId != null ? (linkedSourceRecord?.estimateItems || []).find(it => it.id === w.estimateItemId) : null;
  owiContractBudgetAmount = linkedEstimateItem ? (linkedEstimateItem.amount || 0) : null;
  // Hồ sơ CŨ (trước khi có tính năng nhiều nhà thầu) chỉ có w.contractValue/w.contractAttachments (1 giá
  // trị, không tên nhà thầu) — dựng lại thành 1 dòng để không mất dữ liệu đã nhập trước đó; dòng này tự
  // "nâng cấp" lên cấu trúc contractors[] thật ngay lần Lưu kế tiếp (xem updateOperationWorkItemContract()).
  if (Array.isArray(w.contractors) && w.contractors.length) {
    owiContractors = w.contractors.map(c => ({ name: c.name || '', value: c.value || 0, attachments: (c.attachments || []).slice() }));
  } else if (w.contractValue || (w.contractAttachments || []).length) {
    owiContractors = [{ name: '', value: w.contractValue || 0, attachments: (w.contractAttachments || []).slice() }];
  } else {
    owiContractors = [{ name: '', value: 0, attachments: [] }];
  }
  renderOwiContractorRows();
  const readOnly = linkedSourceRecord?.useConfirmStatus === 'CONFIRMED' || linkedSourceRecord?.status === 'CANCELLED';
  const modal = document.getElementById('operationWorkItemContractModal');
  modal.querySelectorAll('#owiContractorsList input').forEach(el => { el.disabled = readOnly; });
  modal.querySelectorAll('[data-op="addOwiContractorRow"], [data-op="submitOperationWorkItemContract"], [data-op="removeOwiContractorRow"], [data-op="removeOwiContractorAttachment"], #owiContractorsList label.cursor-pointer')
    .forEach(el => el.classList.toggle('hidden', readOnly));
  document.getElementById('owiContractReadOnlyNote').classList.toggle('hidden', !readOnly);
  modal.classList.remove('hidden');
}
function closeOperationWorkItemContractModal() {
  document.getElementById('operationWorkItemContractModal').classList.add('hidden');
}
function addOwiContractorRow() {
  owiContractors.push({ name: '', value: 0, attachments: [] });
  renderOwiContractorRows();
}
function removeOwiContractorRow(idx) {
  if (!owiContractors[idx]) return;
  owiContractors.splice(idx, 1);
  renderOwiContractorRows();
}
// Gõ tên/giá trị KHÔNG render lại cả danh sách (mirror updateOperationEstimateItemField()) — giữ nguyên
// con trỏ/focus đang gõ dở, chỉ cập nhật state; tổng cộng ở chân modal vẫn cần đồng bộ riêng.
function onOwiContractorNameInput(el) {
  const c = owiContractors[Number(el.dataset.idx)];
  if (c) c.name = el.value;
}
function onOwiContractorValueInput(el) {
  const c = owiContractors[Number(el.dataset.idx)];
  if (!c) return;
  c.value = getMoneyValue(el);
  updateOwiContractTotalDisplay();
}
function updateOwiContractTotalDisplay() {
  const totalEl = document.getElementById('owiContractTotalValue');
  if (!totalEl) return;
  const total = owiContractors.reduce((sum, c) => sum + (Number(c.value) || 0), 0);
  totalEl.innerText = formatMoneyDisplay(total) + ' VNĐ';
  const compareEl = document.getElementById('owiContractBudgetCompare');
  if (compareEl) {
    const badge = owiContractBudgetAmount != null ? buildBudgetVsActualBadge(owiContractBudgetAmount, total) : '';
    if (badge) {
      compareEl.innerHTML = `Giá Trị Đầu Tư (dự toán): ${escapeHtml(formatMoneyDisplay(owiContractBudgetAmount))} VNĐ — ${badge}`;
      compareEl.classList.remove('hidden');
    } else {
      compareEl.innerHTML = '';
      compareEl.classList.add('hidden');
    }
  }
}
async function onOwiContractorFileChange(inputEl, idx) {
  const files = Array.from(inputEl.files || []);
  inputEl.value = '';
  if (!files.length) return;
  const c = owiContractors[idx];
  if (!c) return;
  if (owiContractAttachmentUploading) return alert('⏳ Đang tải tệp, vui lòng đợi tải xong rồi thử lại.');
  const remaining = 10 - c.attachments.length;
  if (remaining <= 0) return alert('⛔ Nhà thầu này đã đủ tối đa 10 tệp đính kèm — xoá bớt tệp cũ trước khi thêm mới.');
  const toUpload = files.slice(0, remaining);
  const overflowCount = files.length - toUpload.length;
  owiContractAttachmentUploading = true;
  const failed = [];
  try {
    for (const file of toUpload) {
      try {
        const data = await uploadFileToServer(file, 'operationWorkItemContract');
        c.attachments.push({
          fileUrl: data.fileUrl, fileName: data.fileName || file.name, fileType: data.fileType || file.type,
          uploadedByName: currentUser?.name || '', uploadedAt: new Date().toISOString()
        });
      } catch (err) { failed.push(`${file.name}: ${err.message}`); }
    }
  } finally { owiContractAttachmentUploading = false; }
  renderOwiContractorRows();
  const notices = [];
  if (failed.length) notices.push(`⛔ ${failed.length} tệp tải lỗi:\n${failed.join('\n')}`);
  if (overflowCount > 0) notices.push(`⚠️ Bỏ qua ${overflowCount} tệp — chỉ nhận tối đa 10 tệp đính kèm cho mỗi nhà thầu.`);
  if (notices.length) alert(notices.join('\n\n'));
}
function removeOwiContractorAttachment(idx, fileIdx) {
  const c = owiContractors[idx];
  if (!c || !c.attachments[fileIdx]) return;
  c.attachments.splice(fileIdx, 1);
  renderOwiContractorRows();
}
function renderOwiContractorRows() {
  const listEl = document.getElementById('owiContractorsList');
  if (!listEl) return;
  listEl.innerHTML = owiContractors.map((c, idx) => {
    const chips = (c.attachments || []).map((a, fIdx) => `<span class="inline-flex items-center gap-1 bg-white border rounded px-2 py-0.5 text-[11px]">📎 <a href="${attachmentDownloadUrl(a.fileUrl, null, a.fileName)}" download="${escapeHtml(a.fileName || '')}" class="hover:underline">${escapeHtml(a.fileName)}</a><button type="button" class="text-red-600 font-bold hover:text-red-800" title="Xoá tệp này" data-op="removeOwiContractorAttachment" data-idx="${idx}" data-fidx="${fIdx}">✕</button></span>`).join('');
    return `
    <div class="border rounded p-2.5 bg-gray-50">
      <div class="flex items-center gap-2 mb-1.5">
        <input type="text" value="${escapeHtml(c.name)}" placeholder="Tên nhà thầu (VD: Công ty TNHH A)" data-op-input="onOwiContractorNameInput" data-idx="${idx}" class="border rounded px-2 py-1 text-xs flex-1">
        ${owiContractors.length > 1 ? `<button type="button" data-op="removeOwiContractorRow" data-idx="${idx}" class="text-red-600 hover:text-red-800 text-xs font-bold px-1" title="Xoá nhà thầu này">✕</button>` : ''}
      </div>
      <label class="text-[10px] text-gray-500">Giá Trị Hợp Đồng (VNĐ)</label>
      <input type="text" inputmode="numeric" value="${c.value ? formatMoneyDisplay(c.value) : ''}" placeholder="0" data-op-input="onOwiContractorValueInput" data-idx="${idx}" class="border rounded px-2 py-1.5 text-sm w-full money-input mb-1.5">
      <label class="text-[10px] text-gray-500">📎 Tệp Đính Kèm (tối đa 10 tệp)</label>
      <div class="flex flex-wrap gap-1 mt-1 mb-1">${chips}</div>
      <label class="inline-block bg-white border px-2 py-0.5 rounded text-[11px] font-bold text-gray-700 cursor-pointer hover:bg-gray-50">📤 Tải Tệp
        <input type="file" multiple data-op-change="onOwiContractorFileChange" data-idx="${idx}" class="hidden">
      </label>
    </div>`;
  }).join('');
  updateOwiContractTotalDisplay();
}
async function submitOperationWorkItemContract() {
  const id = Number(document.getElementById('owiContractId').value);
  if (!Number.isFinite(id)) return;
  const payload = {
    contractors: owiContractors.map(c => ({ name: (c.name || '').trim(), value: c.value || 0, attachments: c.attachments }))
  };
  if ((DB.operationWorkItems || []).find(x => x.id === id)?.status === 'DA_NGHIEM_THU') {
    payload.reason = (prompt('Công việc đã nghiệm thu. Lý do sửa giá trị hợp đồng:') || '').trim();
    if (!payload.reason) return;
  }
  try {
    const result = await callRecordAction('operationWorkItems', id, 'contract', payload).catch(err => {
      // Người khác vừa nghiệm thu, máy này chưa biết: hỏi lý do rồi gửi lại.
      if (payload.reason || !/nhập lý do sửa/.test(err.message)) throw err;
      payload.reason = (prompt('Công việc vừa được nghiệm thu. Lý do sửa giá trị hợp đồng:') || '').trim();
      if (!payload.reason) throw err;
      return callRecordAction('operationWorkItems', id, 'contract', payload);
    });
    const idx = DB.operationWorkItems.findIndex(x => x.id === id);
    if (idx !== -1) DB.operationWorkItems[idx] = result.item;
    alert('✅ Đã lưu giá trị hợp đồng!');
    closeOperationWorkItemContractModal();
    renderOperationWorkItemModalBody();
    renderOperationExecutionList();
    renderOperationAcceptanceList();
  } catch (err) { alert(`⛔ ${err.message}`); }
}

// --- Modal "🔗 Liên kết" công việc (VHST-5) — chọn NHIỀU công việc LÁ KHÁC cùng hồ sơ mà công việc đang
// mở PHỤ THUỘC vào ("công việc liên kết" trong yêu cầu người dùng — công việc liên kết phải "kết thúc"
// (Đã nghiệm thu) thì công việc này mới bắt đầu được, xem gate ở buildOperationWorkItemRow()/server
// updateOperationWorkItemProgress()). Danh sách chọn LỌC SẴN client-side (UX, không bắt buộc — server vẫn
// validate lại 400 nếu lọt): loại chính nó, loại công việc CÓ CON (không phải lá), loại công việc mà chọn
// vào sẽ tạo vòng lặp phụ thuộc (item đang mở nằm trong chuỗi dependsOnWorkItemIds của ứng viên đó).
let currentOwiDependencyItemId = null;
// "🔁 Giao Lại" (MỚI, 11/2026) — id công việc đang mở modal Giao Lại, xem openOperationWorkItemReassignModal().
let currentOwiReassignItemId = null;
// Dò "chọn ứng viên X sẽ tạo vòng lặp" — mirror ĐÚNG thuật toán assertNoOperationWorkItemDependencyCycle()
// (lib/recordActions.js): nếu từ X đi theo dependsOnWorkItemIds hiện có mà quay lại đúng itemId đang mở
// thì X không hợp lệ (item đang mở đã (gián tiếp) phụ thuộc X từ trước — chọn X phụ thuộc ngược lại nữa
// là vòng lặp).
function operationWorkItemWouldCycle(itemId, candidateId, items) {
  const byId = new Map(items.map(w => [w.id, w]));
  const visited = new Set();
  const stack = [candidateId];
  let steps = 0;
  while (stack.length && steps < 2000) {
    const cur = stack.pop();
    steps++;
    if (cur === itemId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const next of (byId.get(cur)?.dependsOnWorkItemIds || [])) stack.push(next);
  }
  return false;
}
function openOperationWorkItemDependencyModal(id) {
  const w = (DB.operationWorkItems || []).find(x => x.id === id);
  if (!w) return;
  currentOwiDependencyItemId = id;
  const items = getOperationWorkItemsForRecord(currentWorkItemModalKind, currentWorkItemModalRecordId);
  const selected = new Set(Array.isArray(w.dependsOnWorkItemIds) ? w.dependsOnWorkItemIds : []);
  const candidates = items.filter(x => {
    if (x.id === id) return false;
    if (items.some(y => y.parentWorkItemId === x.id)) return false; // chỉ chọn công việc LÁ
    if (!selected.has(x.id) && operationWorkItemWouldCycle(id, x.id, items)) return false; // sẽ tạo vòng lặp
    return true;
  });
  document.getElementById('owiDependencyModalInfo').innerText = `Công việc: ${w.title}`;
  document.getElementById('owiDependencyList').innerHTML = candidates.length
    ? candidates.map(x => `
        <label class="flex items-center gap-2 py-1 border-b last:border-0">
          <input type="checkbox" class="owi-dependency-cb" value="${x.id}" ${selected.has(x.id) ? 'checked' : ''}>
          <span>${escapeHtml(x.title)} <span class="text-gray-400">(${OPERATION_WORK_ITEM_STATUS_LABELS[x.status] || x.status})</span></span>
        </label>
      `).join('')
    : `<p class="text-gray-400 italic">Không có công việc lá nào khác trong hồ sơ này để liên kết.</p>`;
  document.getElementById('operationWorkItemDependencyModal').classList.remove('hidden');
}
function closeOperationWorkItemDependencyModal() {
  document.getElementById('operationWorkItemDependencyModal').classList.add('hidden');
  currentOwiDependencyItemId = null;
}
async function submitOperationWorkItemDependencies() {
  const id = currentOwiDependencyItemId;
  if (!id) return;
  const dependsOnWorkItemIds = [...document.querySelectorAll('.owi-dependency-cb:checked')].map(cb => Number(cb.value));
  let result;
  try {
    result = await callRecordAction('operationWorkItems', id, 'dependencies', { dependsOnWorkItemIds });
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.operationWorkItems.findIndex(w => w.id === id);
  if (idx !== -1) DB.operationWorkItems[idx] = result.item;
  closeOperationWorkItemDependencyModal();
  renderOperationWorkItemModalBody();
  renderOperationExecutionList();
  renderOperationAcceptanceList();
}

// "🔁 Giao Lại" (MỚI, 11/2026) — mở cho CẢ người phụ trách ĐANG được gán (isWorkItemAssignee) VÀ toàn
// quyền quản lý hồ sơ (mirror ĐÚNG gate server reassignOperationWorkItem()) — xem chú thích đầy đủ tại
// buttonHTML ở buildOperationWorkItemRow() (tìm "🔁 Giao Lại") + reassignOperationWorkItem()
// (lib/recordActions.js). CHỈ đổi "Người Thực Hiện" — Nghiệm Thu giữ nguyên, không hiện/sửa được ở modal
// này (đúng chủ đích thiết kế, không phải thiếu sót).
function openOperationWorkItemReassignModal(id) {
  const w = (DB.operationWorkItems || []).find(x => x.id === id);
  if (!w) return;
  currentOwiReassignItemId = id;
  document.getElementById('owiReassignInfo').innerText = `Công việc: ${w.title}`;
  const activeUsers = (DB.users || []).filter(u => u.active !== false);
  renderPeopleMultiSelect('owiReassignAssignedToPicker', activeUsers, workItemAssignees(w), 'owi-reassign-assignee', {});
  document.getElementById('operationWorkItemReassignModal').classList.remove('hidden');
}
function closeOperationWorkItemReassignModal() {
  document.getElementById('operationWorkItemReassignModal').classList.add('hidden');
  currentOwiReassignItemId = null;
}
async function submitOperationWorkItemReassign() {
  const id = currentOwiReassignItemId;
  if (!id) return;
  const assignedTo = [...document.querySelectorAll('.owi-reassign-assignee:checked')].map(cb => cb.value);
  if (!assignedTo.length) return alert('⛔ Vui lòng chọn ít nhất 1 người thực hiện');
  let result;
  try {
    result = await callRecordAction('operationWorkItems', id, 'reassign', { assignedTo });
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.operationWorkItems.findIndex(w => w.id === id);
  if (idx !== -1) DB.operationWorkItems[idx] = result.item;
  closeOperationWorkItemReassignModal();
  renderOperationWorkItemModalBody();
  renderOperationExecutionList();
}

// --- Form thêm/sửa công việc (gốc hoặc con) --- editItem (tuỳ chọn) = công việc đang sửa, xem
// editOperationWorkItem() ở server — CHỈ sửa được title/mô tả/người phụ trách/người nghiệm thu chỉ
// định/hạn, KHÔNG sửa được kỳ/vị trí trong cây/trạng thái (ẩn hẳn ô chọn Kỳ Thực Hiện khi đang sửa).
function openOperationWorkItemFormModal(parentWorkItemId, editItem) {
  // Mục 4 (RÚT GỌN): "Người Phụ Trách" (personInCharge) KHÔNG còn tự động có quyền sửa nữa — cả SỬA lẫn
  // TẠO (gốc/con) giờ dùng ĐÚNG 1 gate "toàn quyền quản lý hồ sơ" (mirror server
  // assertCanManageOperationRecord()/editOperationWorkItem()).
  const sourceRecord = OPERATION_KIND_META[currentWorkItemModalKind]?.list().find(x => x.id === currentWorkItemModalRecordId);
  const canManage = canManageOperationRecordClient(currentUser, currentWorkItemModalKind, sourceRecord);
  if (editItem) {
    if (!canManage) return alert('⛔ Bạn không có quyền sửa công việc này!');
  } else if (!canManage) {
    return alert('⛔ Bạn không có quyền tạo công việc Thực hiện!');
  }
  currentWorkItemFormParentId = parentWorkItemId;
  currentEditWorkItemId = editItem ? editItem.id : null;
  document.getElementById('operationWorkItemFormModalTitle').innerText = editItem ? '✏️ Sửa Công Việc' : (parentWorkItemId == null ? '➕ Thêm Công Việc Gốc' : '➕ Thêm Việc Con');
  document.getElementById('owiTitle').value = editItem ? editItem.title : '';
  document.getElementById('owiDescription').value = editItem ? (editItem.description || '') : '';
  // Nhiều người phụ trách (Mục E) — renderPeopleMultiSelect() dùng chung khuôn groupMembersPicker.
  const activeUsers = (DB.users || []).filter(u => u.active !== false);
  renderPeopleMultiSelect('owiAssignedToPicker', activeUsers, workItemAssignees(editItem), 'owi-assignee', {});
  document.getElementById('owiAcceptorInput').value = editItem?.acceptorName ? `${editItem.acceptorName} — (${editItem.acceptorUsername})` : '';
  document.getElementById('owiAcceptorUsername').value = editItem?.acceptorUsername || '';
  document.getElementById('owiDeadline').value = editItem?.deadline || '';
  // "Kỳ Thực Hiện" (Tạo Kỳ) đã BỎ HẲN khỏi Lập công việc (yêu cầu người dùng) — ô chọn kỳ luôn ẩn,
  // không còn gửi periodId khi tạo mới (xem submitOperationWorkItemForm()).
  document.getElementById('owiPeriodFieldWrap').classList.add('hidden');
  // VHST-4: Ngày bắt đầu + Tần suất cập nhật tiến độ — CHỈ áp dụng công việc LÁ (mirror server
  // resolveOperationWorkItemScheduleFields()). Khi TẠO MỚI, công việc chưa thể có con nên luôn cho nhập;
  // khi SỬA, ẩn hẳn + xoá giá trị nếu editItem hiện ĐÃ có con (đúng khuôn hasChildren dùng ở
  // buildOperationWorkItemRows()) — tránh gửi lên field mà server chắc chắn từ chối (400).
  const editHasChildren = editItem ? (DB.operationWorkItems || []).some(x => x.parentWorkItemId === editItem.id) : false;
  document.getElementById('owiScheduleFieldWrap').classList.toggle('hidden', editHasChildren);
  document.getElementById('owiScheduleFieldNote').classList.toggle('hidden', !editHasChildren);
  document.getElementById('owiStartDate').value = editHasChildren ? '' : (editItem?.startDate || '');
  document.getElementById('owiProgressUpdateFrequencyDays').value = editHasChildren ? '' : (editItem?.progressUpdateFrequencyDays || '');
  // Mục D: prefill Nghiệm thu ngay/sau N ngày từ editItem (mặc định IMMEDIATE khi tạo mới).
  const isDelayed = editItem?.acceptanceMode === 'DELAYED';
  document.querySelector(`input[name="owiAcceptanceMode"][value="${isDelayed ? 'DELAYED' : 'IMMEDIATE'}"]`).checked = true;
  document.getElementById('owiAcceptanceDelayDays').value = isDelayed ? (editItem?.acceptanceDelayDays || '') : '';
  onOwiAcceptanceModeChange();
  // Phản hồi người dùng (lần 3): alert() ở submitOperationWorkItemForm() chỉ chặn LÚC BẤM LƯU, lịch chọn
  // ngày (input type=date) vẫn cho chọn tự do bất kỳ ngày nào tới lúc đó — set min/max NGAY khi mở modal
  // (khớp giá trị hiện có) + mỗi khi 1 trong 2 ô đổi (xem syncOwiDateBounds()/OP_CHANGE_ACTIONS) để trình
  // duyệt tự làm mờ/chặn chọn ngày không hợp lệ NGAY TRONG lịch, không phải đợi tới lúc Lưu mới báo lỗi.
  syncOwiDateBounds();
  renderDynamicInputsForModule('OPERATION_WORK_ITEM', 'dynamicFieldsContainer_OPERATION_WORK_ITEM');
  document.getElementById('operationWorkItemFormModal').classList.remove('hidden');
  // C1 (11/2026, yêu cầu QA "di dời tự do được bảng Thêm Công Việc Gốc") — modal cố định giữa màn hình
  // trước đây che mất bảng danh sách phía sau; makeModalDraggable() (core.js) tự reset vị trí mỗi lần
  // gọi, nên gọi ngay sau khi hiện modal là đủ, không cần tách theo chế độ Thêm Gốc/Thêm Con/Sửa.
  makeModalDraggable('operationWorkItemFormModalPanel', '.p-4.border-b');
}
// Toggle hiện/ẩn ô số ngày theo lựa chọn radio "Nghiệm thu ngay"/"Nghiệm thu sau N ngày" (Mục D).
function onOwiAcceptanceModeChange() {
  const isDelayed = document.querySelector('input[name="owiAcceptanceMode"]:checked')?.value === 'DELAYED';
  document.getElementById('owiAcceptanceDelayDays').classList.toggle('hidden', !isDelayed);
  document.getElementById('owiAcceptanceDelayDaysLabel').classList.toggle('hidden', !isDelayed);
}
// Chặn NGAY LÚC CHỌN (không chỉ báo lỗi sau khi bấm Lưu) — xem chú thích ở lời gọi trong
// openOperationWorkItemFormModal() và ở OP_CHANGE_ACTIONS. Set min/max HTML5 mỗi khi 1 trong 2 ô đổi giá
// trị: Hạn Hoàn Thành không cho chọn TRƯỚC Ngày Bắt Đầu hiện có, và ngược lại.
function syncOwiDateBounds() {
  const startEl = document.getElementById('owiStartDate');
  const deadlineEl = document.getElementById('owiDeadline');
  if (!startEl || !deadlineEl) return;
  deadlineEl.min = startEl.value || '';
  startEl.max = deadlineEl.value || '';
}
function closeOperationWorkItemFormModal() {
  document.getElementById('operationWorkItemFormModal').classList.add('hidden');
  currentWorkItemFormParentId = null;
  currentEditWorkItemId = null;
}
function openOperationWorkItemEditModal(id) {
  const item = (DB.operationWorkItems || []).find(w => w.id === id);
  if (!item) return;
  openOperationWorkItemFormModal(null, item);
}
function resolveOwiAcceptorInput(rawValue) {
  const m = rawValue.match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('owiAcceptorUsername').value = m ? m[2].trim() : '';
}

// D2 (11/2026, yêu cầu QA "có cảnh báo gửi email khi gán phụ trách + đổi trạng thái công việc") — CHỈ 2
// mốc trạng thái (bắt đầu + hoàn thành/nghiệm thu), KHÔNG phải mọi lần cập nhật ghi chú tiến độ, để
// tránh spam hộp thư như yêu cầu gốc đã nêu rõ. Người nhận: (1) gán phụ trách -> NGƯỜI ĐƯỢC GÁN MỚI
// (không phải người gán); (2) đổi trạng thái -> NGƯỜI KHỞI TẠO hồ sơ (ptcv/record creator), KHÔNG PHẢI
// admin hệ thống (người dùng xác nhận rõ "ptcv ko phải admin" khi chốt phạm vi mục này). Tự loại
// currentUser khỏi người nhận ở cả 2 trường hợp (tự gán cho mình/tự cập nhật trạng thái việc mình tạo)
// — không cần báo lại chính người vừa bấm. CHỈ áp dụng operationStoreOpenings/operationRepairs (2 kind
// duy nhất có "Thực hiện"/Công Việc — operationOrders không có, xem operationSourceType() ở trên).
function operationWorkItemSourceRecord(kind, recordId) {
  const meta = OPERATION_KIND_META[kind];
  return meta ? meta.list().find(x => x.id === recordId) : null;
}
function operationKindFromSourceType(sourceType) {
  return sourceType === 'OPERATION_STORE_OPENING' ? 'operationStoreOpenings' : 'operationRepairs';
}
function notifyOperationWorkItemAssigned(item, newlyAssignedUsernames, sourceRecord, kind) {
  if (!sourceRecord || !newlyAssignedUsernames || !newlyAssignedUsernames.length) return;
  const recipients = newlyAssignedUsernames.filter(u => u && u !== currentUser.username);
  if (!recipients.length) return;
  const meta = OPERATION_KIND_META[kind];
  const subject = `[Vận Hành] Bạn được gán phụ trách công việc "${item.title}"`;
  const body = [
    'Bạn vừa được gán phụ trách 1 công việc Thực hiện trong hệ thống:',
    '',
    `- Hồ sơ: ${meta.titleField(sourceRecord)} (${sourceRecord.code})`,
    `- Công việc: ${item.title}`,
    `- Hạn hoàn thành: ${item.deadline || 'Không quy định'}`,
    '',
    'Vui lòng truy cập hệ thống để xem chi tiết và thực hiện.'
  ].join('\n');
  notifyUsersByEmail(meta.logModule, 'NOTIFY_WORK_ITEM_ASSIGNED', sourceRecord.code, recipients, subject, body);
}
// Việc gửi nghiệm thu: báo người được chỉ định, chưa chỉ định thì báo người tạo hồ sơ.
function notifyOperationWorkItemSubmitted(item, sourceRecord, kind) {
  const to = item.acceptorUsername || sourceRecord?.creator;
  if (!to || to === currentUser.username) return;
  const meta = OPERATION_KIND_META[kind];
  notifyUsersByEmail(meta.logModule, 'NOTIFY_WORK_ITEM_SUBMITTED', sourceRecord.code, [to], `[Vận Hành] Công việc "${item.title}" đang chờ nghiệm thu`, [
    'Công việc dưới đây đã làm xong và đang chờ nghiệm thu:',
    '',
    `- Hồ sơ: ${meta.titleField(sourceRecord)} (${sourceRecord.code})`,
    `- Công việc: ${item.title}`,
    `- Người phụ trách: ${(item.assignedToName || []).join(', ') || '(chưa gán)'}`,
    '',
    'Người thực hiện không tự nghiệm thu được việc của mình. Vui lòng truy cập hệ thống, tab Nghiệm thu, để nghiệm thu hoặc chọn Người Nghiệm Thu khác.'
  ].join('\n'));
}
function notifyOperationWorkItemStatusMilestone(item, milestone, sourceRecord, kind) {
  if (!sourceRecord || !sourceRecord.creator || sourceRecord.creator === currentUser.username) return;
  const meta = OPERATION_KIND_META[kind];
  const actionType = milestone === 'STARTED' ? 'NOTIFY_WORK_ITEM_STARTED' : 'NOTIFY_WORK_ITEM_ACCEPTED';
  const subject = milestone === 'STARTED'
    ? `[Vận Hành] Công việc "${item.title}" đã bắt đầu thực hiện`
    : `[Vận Hành] Công việc "${item.title}" đã hoàn thành nghiệm thu`;
  const body = [
    milestone === 'STARTED'
      ? 'Công việc dưới đây trong hồ sơ của Anh/Chị đã bắt đầu thực hiện:'
      : 'Công việc dưới đây trong hồ sơ của Anh/Chị đã hoàn thành nghiệm thu:',
    '',
    `- Hồ sơ: ${meta.titleField(sourceRecord)} (${sourceRecord.code})`,
    `- Công việc: ${item.title}`,
    `- Người phụ trách: ${(item.assignedToName || []).join(', ') || '(chưa gán)'}`,
    '',
    'Vui lòng truy cập hệ thống để xem chi tiết.'
  ].join('\n');
  notifyUsersByEmail(meta.logModule, actionType, sourceRecord.code, [sourceRecord.creator], subject, body);
}

async function submitOperationWorkItemForm(e) {
  e.preventDefault();
  const title = document.getElementById('owiTitle').value.trim();
  if (!title) return alert('Vui lòng nhập tên công việc');
  const description = document.getElementById('owiDescription').value.trim();
  // Nhiều người phụ trách (Mục E) — chỉ gửi username, server tự resolve tên hiển thị (assignedToName).
  const assignedTo = [...document.querySelectorAll('input.owi-assignee:checked')].map(cb => cb.value);
  const acceptorUsername = document.getElementById('owiAcceptorUsername').value || null;
  const acceptorInputVal = document.getElementById('owiAcceptorInput').value.trim();
  if (acceptorInputVal && !acceptorUsername) {
    return alert('Vui lòng chọn đúng người nghiệm thu từ danh sách gợi ý (gõ tên hoặc tài khoản để tìm)!');
  }
  const acceptorName = acceptorUsername ? acceptorInputVal.split(' — ')[0].trim() : null;
  const deadline = document.getElementById('owiDeadline').value;
  const acceptanceMode = document.querySelector('input[name="owiAcceptanceMode"]:checked')?.value || 'IMMEDIATE';
  const acceptanceDelayDays = acceptanceMode === 'DELAYED' ? (Number(document.getElementById('owiAcceptanceDelayDays').value) || 0) : null;
  if (acceptanceMode === 'DELAYED' && (!acceptanceDelayDays || acceptanceDelayDays <= 0)) {
    return alert('Vui lòng nhập số ngày nghiệm thu hợp lệ (số nguyên dương)');
  }
  // VHST-4: Ngày bắt đầu + Tần suất cập nhật tiến độ — khi ô đang ẨN (công việc có con, xem
  // openOperationWorkItemFormModal()) 2 input này rỗng sẵn nên gửi lên null, đúng hành vi "không áp
  // dụng đầu mục tổ chức" (server resolveOperationWorkItemScheduleFields() cũng tự chấp nhận rỗng).
  const startDate = document.getElementById('owiStartDate').value || null;
  const progressUpdateFrequencyDaysRaw = document.getElementById('owiProgressUpdateFrequencyDays').value;
  const progressUpdateFrequencyDays = progressUpdateFrequencyDaysRaw ? Number(progressUpdateFrequencyDaysRaw) : null;
  if (progressUpdateFrequencyDaysRaw && (!Number.isInteger(progressUpdateFrequencyDays) || progressUpdateFrequencyDays <= 0)) {
    return alert('Vui lòng nhập Tần suất cập nhật tiến độ hợp lệ (số nguyên dương, đơn vị ngày)');
  }
  // Chặn "Ngày bắt đầu" sau "Hạn Hoàn Thành" — feedback NGAY phía client, nguồn sự thật thật vẫn là
  // resolveOperationWorkItemScheduleFields() (lib/recordActions.js), chỉ so sánh khi CẢ 2 field đều có
  // giá trị (mirror đúng nguyên tắc "deadline hiện không bắt buộc").
  if (startDate && deadline && startDate > deadline) {
    return alert('⛔ Ngày bắt đầu không được sau Hạn hoàn thành. Vui lòng kiểm tra lại.');
  }

  if (currentEditWorkItemId != null) {
    // D2: chụp lại người phụ trách CŨ trước khi gửi payload — để sau khi sửa xong chỉ báo email cho
    // người MỚI được thêm vào (không báo lại người đã có từ trước, tránh spam mỗi lần sửa khác).
    const oldAssignedTo = workItemAssignees(DB.operationWorkItems.find(w => w.id === currentEditWorkItemId));
    const payload = { title, description, assignedTo, acceptorUsername, acceptorName, deadline, acceptanceMode, acceptanceDelayDays, startDate, progressUpdateFrequencyDays };
    let updated;
    try {
      const result = await callRecordAction('operationWorkItems', currentEditWorkItemId, 'edit', payload);
      updated = result.item;
    } catch (err) { return alert(`⛔ ${err.message}`); }
    const idx = DB.operationWorkItems.findIndex(w => w.id === updated.id);
    if (idx !== -1) DB.operationWorkItems[idx] = updated;
    const newlyAssigned = workItemAssignees(updated).filter(u => !oldAssignedTo.includes(u));
    if (newlyAssigned.length) {
      notifyOperationWorkItemAssigned(updated, newlyAssigned, operationWorkItemSourceRecord(currentWorkItemModalKind, currentWorkItemModalRecordId), currentWorkItemModalKind);
    }
    closeOperationWorkItemFormModal();
    renderOperationWorkItemModalBody();
    renderOperationExecutionList();
    renderOperationAcceptanceList();
    return;
  }

  let customData;
  try {
    customData = await collectDynamicFieldsData('OPERATION_WORK_ITEM');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  // "Kỳ Thực Hiện" (Tạo Kỳ) đã bỏ hẳn khỏi Lập công việc — không còn gửi periodId (server nhận thiếu
  // field này là hợp lệ, xem createOperationWorkItem() ở lib/recordActions.js, "KHÔNG BẮT BUỘC" từ trước).
  const payload = {
    sourceType: operationSourceType(currentWorkItemModalKind),
    sourceId: currentWorkItemModalRecordId,
    parentWorkItemId: currentWorkItemFormParentId,
    title, description, assignedTo, acceptorUsername, acceptorName, deadline, acceptanceMode, acceptanceDelayDays,
    startDate, progressUpdateFrequencyDays, customData
  };
  let newItem;
  try {
    const result = await callRecordCreate('operationWorkItems', payload);
    newItem = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.operationWorkItems.push(newItem);
  // Audit nghiệp vụ (đợt 4): mirror ĐÚNG fix server (routes/records.js POST /operationWorkItems) — thêm
  // việc con mới vào 1 cha đang "Đang nghiệm thu" trước đây làm cha "kẹt" sai trạng thái vì không có nơi
  // nào tính lại cascade sau khi TẠO (chỉ /progress và /accept mới gọi). No-op nếu vừa tạo việc GỐC
  // (parentWorkItemId null).
  syncOperationWorkItemAncestorsClient(newItem.parentWorkItemId);
  // D2: báo email ngay cho người được gán phụ trách lúc TẠO (nếu có chọn sẵn).
  if (workItemAssignees(newItem).length) {
    notifyOperationWorkItemAssigned(newItem, workItemAssignees(newItem), operationWorkItemSourceRecord(currentWorkItemModalKind, currentWorkItemModalRecordId), currentWorkItemModalKind);
  }
  closeOperationWorkItemFormModal();
  renderOperationWorkItemModalBody();
  renderOperationExecutionList();
  renderOperationAcceptanceList();
}

// ---------- Import/Export Excel Danh Sách Công Việc (Thực hiện) — cùng cơ chế Danh Mục Đầu Tư ở trên:
// XUẤT dùng downloadXlsxFromServer() có sẵn; NHẬP đọc qua routes/operationImport.js (server parse, trả
// JSON, CHỈ việc GỐC — xem chú thích parseOperationWorkItemImportXlsx()) rồi lần lượt gọi
// callRecordCreate('operationWorkItems', ...) NHƯ THÊM TAY cho từng dòng, giữ nguyên toàn bộ validate/
// quyền ở createOperationWorkItem(). ----------
async function exportOperationWorkItems() {
  const items = getOperationWorkItemsForRecord(currentWorkItemModalKind, currentWorkItemModalRecordId);
  if (!items.length) return alert('Chưa có công việc nào để xuất.');
  const columns = [
    { header: 'Tên Công Việc', key: 'title', width: 30 }, { header: 'Mô Tả', key: 'description', width: 26 },
    { header: 'Người Phụ Trách', key: 'assignedTo', width: 26 }, { header: 'Người Nghiệm Thu', key: 'acceptor', width: 22 },
    { header: 'Hạn Hoàn Thành', key: 'deadline', width: 16 }, { header: 'Trạng Thái', key: 'status', width: 20 },
    // ĐỔI THIẾT KẾ (11/2026, phản hồi người dùng sau demo v29.18): "Giá Trị Đầu Tư" trước đây lấy
    // sourceRecord.estimateTotalAmount (tổng CẢ hồ sơ, giống nhau ở mọi dòng — SAI, người dùng phát
    // hiện) — nay tính ĐÚNG theo từng công việc, tra Chi Phí của hạng mục Danh Mục Đầu Tư sinh ra công
    // việc đó qua w.estimateItemId (mirror ĐÚNG investmentValueCell ở buildOperationWorkItemRow()).
    // Công việc tạo tay (không qua Danh Mục Đầu Tư) -> 0 (không có hạng mục nguồn để tra). "Giá Trị Hợp
    // Đồng" nhập tay/import, người phụ trách tự điền qua updateOperationWorkItemContract().
    { header: 'Giá Trị Đầu Tư (VNĐ)', key: 'investmentValue', width: 20 },
    { header: 'Giá Trị Hợp Đồng (VNĐ)', key: 'contractValue', width: 20 },
    { header: 'Tệp Đính Kèm HĐ', key: 'contractAttachments', width: 30 },
    { header: 'Việc Con Của', key: 'parentTitle', width: 30 }
  ];
  const byId = new Map(items.map(w => [w.id, w]));
  const sourceRecord = operationWorkItemSourceRecord(currentWorkItemModalKind, currentWorkItemModalRecordId);
  const estimateItemsById = new Map((sourceRecord?.estimateItems || []).map(it => [it.id, it]));
  const rows = items.map(w => ({
    title: w.title, description: w.description || '',
    assignedTo: (Array.isArray(w.assignedToName) ? w.assignedToName : (w.assignedToName ? [w.assignedToName] : [])).join(', '),
    acceptor: w.acceptorName || '', deadline: w.deadline || '',
    status: OPERATION_WORK_ITEM_STATUS_LABELS[w.status] || w.status || '',
    investmentValue: (w.estimateItemId != null ? estimateItemsById.get(w.estimateItemId)?.amount : 0) || 0,
    contractValue: w.contractValue || 0,
    contractAttachments: (w.contractAttachments || []).map(a => a.fileName).join(', '),
    parentTitle: w.parentWorkItemId != null ? (byId.get(w.parentWorkItemId)?.title || '') : ''
  }));
  await downloadXlsxFromServer('Danh_Sach_Cong_Viec.xlsx', 'Danh Sách Công Việc', columns, rows);
}
const OPERATION_WORK_ITEM_STATUS_LABELS = {
  CHUA_BAT_DAU: 'Chưa bắt đầu', DANG_THUC_HIEN: 'Đang thực hiện', DANG_NGHIEM_THU: 'Đang nghiệm thu', DA_NGHIEM_THU: 'Đã nghiệm thu'
};
// So trùng Tên Công Việc với các công việc GỐC (parentWorkItemId null — đúng phạm vi "chỉ công việc
// GỐC" của cả tính năng này, xem chú thích WORKITEM_COLUMNS ở lib/operationImport.js) đang tải của
// ĐÚNG hồ sơ đang mở (currentWorkItemModalKind/currentWorkItemModalRecordId) — cùng công thức chuẩn hoá
// với normalizeDedupKey() (lib/importDedup.js) nhưng viết lại tại client vì trình duyệt không import
// được module phía server; route parse-import không có sourceId cụ thể ở bước đọc file nên chỉ tự đánh
// dấu được duplicateInFile, còn duplicateExisting phải tự tính ở đây.
function operationWorkItemImportNormalizeText(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

let operationWorkItemImportPreviewItems = [];
async function onOperationWorkItemImportFileChange(event) {
  const file = event.target.files[0];
  operationWorkItemImportPreviewItems = [];
  const previewWrap = document.getElementById('operationWorkItemImportPreviewWrap');
  const confirmBtn = document.getElementById('operationWorkItemImportConfirmBtn');
  if (previewWrap) previewWrap.classList.add('hidden');
  if (confirmBtn) confirmBtn.classList.add('hidden');
  const statusEl = document.getElementById('operationWorkItemImportStatus');
  if (!file) { if (statusEl) statusEl.innerText = ''; return; }
  if (statusEl) statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/operation/workitem-parse-import', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    // duplicateExisting: so với các công việc GỐC đang tải của ĐÚNG hồ sơ đang mở (server không biết
    // đang sửa hồ sơ nào ở bước đọc file, chỉ tự đánh dấu được duplicateInFile).
    const existingTitles = new Set(getOperationWorkItemsForRecord(currentWorkItemModalKind, currentWorkItemModalRecordId)
      .filter(w => w.parentWorkItemId == null).map(w => operationWorkItemImportNormalizeText(w.title)));
    data.items.forEach((it, idx) => {
      it._idx = idx;
      if (!it.duplicateExisting) it.duplicateExisting = existingTitles.has(operationWorkItemImportNormalizeText(it.title));
      // Mặc định BỎ CHỌN checkbox "Tạo" cho công việc nghi trùng (an toàn hơn), người dùng tự tick lại
      // nếu vẫn muốn thêm — mirror ĐÚNG khuôn Budget Lines/Danh Mục Đầu Tư ở trên.
      it.include = !it.duplicateInFile && !it.duplicateExisting;
    });
    operationWorkItemImportPreviewItems = data.items;
    const dupCount = data.items.filter(it => it.duplicateInFile || it.duplicateExisting).length;
    if (statusEl) statusEl.innerText = `✅ Đọc file "${data.fileName}": ${data.items.length} công việc gốc`
      + (dupCount ? `, ${dupCount} dòng NGHI TRÙNG (đã bỏ chọn sẵn, tick lại nếu vẫn muốn thêm).` : '.') + ' Chọn dòng cần tạo rồi bấm nút bên dưới.';
    const previewBody = document.getElementById('operationWorkItemImportPreviewBody');
    if (previewBody) previewBody.innerHTML = data.items.map((it) => {
      const dupNote = it.duplicateInFile ? '⚠️ Trùng dòng khác trong file này'
        : (it.duplicateExisting ? '⚠️ Trùng Tên Công Việc đã có (công việc gốc)' : '');
      return `<tr class="border-t${dupNote ? ' bg-amber-50' : ''}">
        <td class="p-1"><input type="checkbox" data-op-change="toggleOperationWorkItemImportRow" data-idx="${it._idx}" ${it.include ? 'checked' : ''}></td>
        <td class="p-1">${escapeHtml(it.title)}</td>
        <td class="p-1">${escapeHtml((it.assignedTo || []).join(', '))}</td>
        <td class="p-1">${escapeHtml(it.acceptorUsername || '')}</td>
        <td class="p-1">${escapeHtml(formatDateVN(it.deadline || ''))}</td>
        <td class="p-1">${it.contractValue ? escapeHtml(formatMoneyDisplay(it.contractValue)) : ''}</td>
        <td class="p-1 text-amber-700">${escapeHtml([it.description, dupNote].filter(Boolean).join(' — '))}</td>
      </tr>`;
    }).join('');
    if (previewWrap) previewWrap.classList.remove('hidden');
    if (confirmBtn && data.items.length) confirmBtn.classList.remove('hidden');
  } catch (err) {
    if (statusEl) statusEl.innerText = `⛔ ${err.message}`;
  } finally {
    event.target.value = '';
  }
}
// Tick/bỏ tick 1 công việc xem trước (VD dòng bị đánh dấu nghi trùng, người dùng vẫn muốn thêm) — chỉ
// đổi cờ include, không render lại toàn bộ bảng, cùng khuôn toggleOperationEstimateImportRow().
function toggleOperationWorkItemImportRow(idxStr) {
  const idx = Number(idxStr);
  const it = operationWorkItemImportPreviewItems.find(x => x._idx === idx);
  if (it) it.include = !it.include;
}
// Tạo THẬT các công việc gốc ĐƯỢC TICK CHỌN — lần lượt gọi callRecordCreate('operationWorkItems', ...)
// như thêm tay, server (createOperationWorkItem(), lib/recordActions.js) mới là nơi xác thực thật.
async function confirmOperationWorkItemImport() {
  const selected = operationWorkItemImportPreviewItems.filter(it => it.include);
  if (!selected.length) return alert('Chưa có công việc nào được chọn để tạo.');
  const statusEl = document.getElementById('operationWorkItemImportStatus');
  let created = 0, failed = 0;
  const reasons = new Set();
  for (const row of selected) {
    try {
      const result = await callRecordCreate('operationWorkItems', {
        sourceType: operationSourceType(currentWorkItemModalKind), sourceId: currentWorkItemModalRecordId,
        parentWorkItemId: null, title: row.title, description: row.description || '',
        assignedTo: row.assignedTo || [], acceptorUsername: row.acceptorUsername || null, deadline: row.deadline || '',
        contractValue: row.contractValue || 0
      });
      DB.operationWorkItems.push(result.item);
      created += 1;
    } catch (err) { failed += 1; reasons.add(err.message); }
  }
  operationWorkItemImportPreviewItems = [];
  renderOperationWorkItemModalBody();
  renderOperationExecutionList();
  renderOperationAcceptanceList();
  const newStatusEl = document.getElementById('operationWorkItemImportStatus') || statusEl;
  if (newStatusEl) newStatusEl.innerText = `✅ Đã tạo ${created}/${selected.length} công việc gốc từ file.${failed ? ` ⚠️ ${failed} dòng lỗi: ${[...reasons].slice(0, 3).join('; ')}` : ''}`;
}

async function updateOperationWorkItemProgressAction(id, newStatus, note) {
  // D2: chụp lại trạng thái CŨ trước khi gọi action — để phân biệt lượt chuyển THẬT CHUA_BAT_DAU ->
  // DANG_THUC_HIEN (mốc "bắt đầu") với lượt LẶP LẠI DANG_THUC_HIEN (chỉ ghi thêm ghi chú tiến độ, cùng
  // newStatus gửi lên nhưng KHÔNG phải mốc "bắt đầu" — xem openOperationWorkItemProgressModal()).
  const oldStatus = DB.operationWorkItems.find(w => w.id === id)?.status;
  let result;
  try {
    result = await callRecordAction('operationWorkItems', id, 'progress', { status: newStatus, note: note || '' });
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.operationWorkItems.findIndex(w => w.id === id);
  if (idx !== -1) DB.operationWorkItems[idx] = result.item;
  syncOperationWorkItemAncestorsClient(result.item.parentWorkItemId);
  if (oldStatus === 'CHUA_BAT_DAU' && result.item.status === 'DANG_THUC_HIEN') {
    const kind = operationKindFromSourceType(result.item.sourceType);
    notifyOperationWorkItemStatusMilestone(result.item, 'STARTED', operationWorkItemSourceRecord(kind, result.item.sourceId), kind);
  }
  if (result.item.status === 'DANG_NGHIEM_THU') {
    const kind = operationKindFromSourceType(result.item.sourceType);
    notifyOperationWorkItemSubmitted(result.item, operationWorkItemSourceRecord(kind, result.item.sourceId), kind);
  }
  renderOperationWorkItemModalBody();
  renderOperationExecutionList();
  renderOperationAcceptanceList();
}

// C3 (11/2026, yêu cầu QA "có chức năng xóa đối với Tên công việc có trạng thái Chưa bắt đầu") — mirror
// ĐÚNG logic BFS gom id công việc con collectOperationWorkItemDescendantIds() ở server (routes/records.js)
// để tự dọn CẢ NHÁNH khỏi DB.operationWorkItems phía client sau khi server xoá xong (route delete chỉ trả
// {ok:true}, không trả lại item/descendantIds) — tránh phải gọi lại loadDataGroup() (hàm đó có cache, gọi
// lại không tự refetch). Dùng showConfirmModal() dùng chung, mirror pattern cancelOperationRepairClient().
function deleteOperationWorkItemClient(id) {
  const w = DB.operationWorkItems.find(x => x.id === id);
  if (!w) return;
  const descendantIds = [];
  const queue = DB.operationWorkItems.filter(x => x.parentWorkItemId === id).map(x => x.id);
  while (queue.length) {
    const curId = queue.shift();
    descendantIds.push(curId);
    DB.operationWorkItems.filter(x => x.parentWorkItemId === curId).forEach(x => queue.push(x.id));
  }
  const confirmBody = descendantIds.length
    ? `<p>Bạn có chắc chắn muốn <b>xoá</b> công việc "<b>${escapeHtml(w.title)}</b>" cùng <b>${descendantIds.length} công việc con</b> trong nhánh?</p><p class="mt-2 text-red-600 font-bold">Thao tác này KHÔNG thể hoàn tác.</p>`
    : `<p>Bạn có chắc chắn muốn <b>xoá</b> công việc "<b>${escapeHtml(w.title)}</b>"?</p><p class="mt-2 text-red-600 font-bold">Thao tác này KHÔNG thể hoàn tác.</p>`;
  showConfirmModal({
    title: '🗑️ Xác Nhận Xoá Công Việc',
    bodyHTML: confirmBody,
    confirmLabel: 'Xoá Công Việc',
    onConfirm: async () => {
      const parentWorkItemId = w.parentWorkItemId;
      try {
        await callRecordAction('operationWorkItems', id, 'delete', {});
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const removedIds = new Set([id, ...descendantIds]);
      DB.operationWorkItems = DB.operationWorkItems.filter(x => !removedIds.has(x.id));
      syncOperationWorkItemAncestorsClient(parentWorkItemId);
      alert('✅ Đã xoá công việc!');
      renderOperationWorkItemModalBody();
      renderOperationExecutionList();
      renderOperationAcceptanceList();
    }
  });
}

// --- Modal "🔄 Cập Nhật Tiến Độ" công việc Vận Hành (Correction 3, mirror #taskProgressModal) ---
// Đợt sửa "cập nhật tiến độ liên tục, không ép đổi trạng thái" (mirror ĐÚNG openTaskProgressModal() của
// module Công Việc, xem module-congviec.js): khi đang DANG_THUC_HIEN, dropdown giờ có 2 lựa chọn — "vẫn
// đang thực hiện, chỉ ghi thêm ghi chú tiến độ" (tự lặp lại DANG_THUC_HIEN, bắt buộc nhập ghi chú, KHÔNG
// đổi trạng thái) HOẶC "Hoàn thành — Nộp nghiệm thu" (đổi hẳn sang DANG_NGHIEM_THU) — người dùng CHỦ
// ĐỘNG chọn, không còn bị ép chọn ngay "hoàn thành" mỗi lần chỉ muốn ghi tiến độ. Khớp server mirror ở
// updateOperationWorkItemProgress() (lib/recordActions.js, allowedNext.DANG_THUC_HIEN nay có cả chính nó).
let currentOwiProgressItemId = null;
function openOperationWorkItemProgressModal(id) {
  const w = DB.operationWorkItems.find(x => x.id === id);
  if (!w) return;
  currentOwiProgressItemId = id;
  document.getElementById('owiProgressInfo').innerText = `${w.title} — Trạng thái hiện tại: ${w.status === 'CHUA_BAT_DAU' ? 'Chưa bắt đầu' : w.status === 'DANG_THUC_HIEN' ? 'Đang thực hiện' : w.status}`;
  let nextOptions;
  if (w.status === 'CHUA_BAT_DAU') {
    nextOptions = [{ value: 'DANG_THUC_HIEN', label: '🔵 Bắt đầu thực hiện', requireNote: false }];
  } else if (w.status === 'DANG_THUC_HIEN') {
    nextOptions = [
      { value: 'DANG_THUC_HIEN', label: '🔵 Vẫn đang thực hiện (cập nhật ghi chú tiến độ)', requireNote: true },
      { value: 'DANG_NGHIEM_THU', label: '✅ Hoàn thành — Nộp nghiệm thu', requireNote: false }
    ];
  } else {
    nextOptions = [];
  }
  const select = document.getElementById('owiProgressNewStatus');
  select.innerHTML = nextOptions.map(o => `<option value="${o.value}" data-require-note="${o.requireNote ? '1' : ''}">${o.label}</option>`).join('')
    || '<option value="">— Không còn bước tiếp theo —</option>';
  document.getElementById('owiProgressNote').value = '';
  document.getElementById('operationWorkItemProgressModal').classList.remove('hidden');
}
function closeOperationWorkItemProgressModal() {
  document.getElementById('operationWorkItemProgressModal').classList.add('hidden');
  currentOwiProgressItemId = null;
}
async function confirmOperationWorkItemProgress() {
  const id = currentOwiProgressItemId;
  const select = document.getElementById('owiProgressNewStatus');
  const newStatus = select.value;
  if (!id || !newStatus) return alert('Không còn bước cập nhật nào tiếp theo cho công việc này.');
  const note = document.getElementById('owiProgressNote').value.trim();
  const requireNote = select.selectedOptions[0]?.dataset.requireNote === '1';
  if (requireNote && !note) {
    return alert('⛔ Vui lòng nhập ghi chú tiến độ trước khi cập nhật!');
  }
  await updateOperationWorkItemProgressAction(id, newStatus, note);
  closeOperationWorkItemProgressModal();
}

// --- Nghiệm thu / Bổ sung ---
let currentAcceptanceActionItemId = null;
let currentAcceptanceActionType = null;
function openOperationAcceptanceActionModal(itemId, action) {
  currentAcceptanceActionItemId = itemId;
  currentAcceptanceActionType = action;
  document.getElementById('operationAcceptanceActionModalTitle').innerText = action === 'ACCEPT' ? '✅ Xác Nhận Nghiệm Thu' : '🔄 Yêu Cầu Bổ Sung';
  document.getElementById('opAcceptanceReason').value = '';
  document.getElementById('operationAcceptanceActionModal').classList.remove('hidden');
}
function closeOperationAcceptanceActionModal() {
  document.getElementById('operationAcceptanceActionModal').classList.add('hidden');
  currentAcceptanceActionItemId = null; currentAcceptanceActionType = null;
}
async function confirmOperationAcceptanceAction() {
  const reason = document.getElementById('opAcceptanceReason').value.trim();
  if (!reason) return alert('Vui lòng nhập lý do!');
  const actionType = currentAcceptanceActionType;
  const itemId = currentAcceptanceActionItemId;
  let result;
  try {
    result = await callRecordAction('operationWorkItems', itemId, 'accept', { action: actionType, reason });
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.operationWorkItems.findIndex(w => w.id === result.item.id);
  if (idx !== -1) DB.operationWorkItems[idx] = result.item;
  if (actionType === 'ACCEPT') {
    syncOperationWorkItemAncestorsClient(result.item.parentWorkItemId);
    // D2: mốc "hoàn thành/nghiệm thu" — CHỈ ACCEPT thật (REQUEST_INFO giữ nguyên DANG_NGHIEM_THU, chưa
    // xong, không phải mốc này).
    const kind = operationKindFromSourceType(result.item.sourceType);
    notifyOperationWorkItemStatusMilestone(result.item, 'ACCEPTED', operationWorkItemSourceRecord(kind, result.item.sourceId), kind);
  }
  closeOperationAcceptanceActionModal();
  renderOperationWorkItemModalBody();
  renderOperationExecutionList();
  renderOperationAcceptanceList();
  alert(actionType === 'ACCEPT' ? '✅ Đã nghiệm thu công việc!' : '✅ Đã ghi nhận yêu cầu bổ sung!');
}

// ==========================================
// VẬN HÀNH > ĐƠN HÀNG > "📥 Nhập Hàng" / "🚫 Hủy Nhập" (đợt "Báo Cáo + Nhập Hàng") — modal xác nhận dùng
// chung cho cả 2 hành động, cùng khuôn operationAcceptanceActionModal ở trên (RECEIVE không bắt buộc lý
// do — hàng về đúng như đơn thì không cần giải trình gì thêm; CANCEL bắt buộc, khớp
// cancelOperationOrderReceipt() ở lib/recordActions.js đòi payload.reason không rỗng).
// ==========================================
let currentReceiptActionOrderId = null;
let currentReceiptActionType = null; // 'RECEIVE' | 'CANCEL'
function openOperationOrderReceiptActionModal(id, action) {
  currentReceiptActionOrderId = id;
  currentReceiptActionType = action;
  document.getElementById('operationOrderReceiptModalTitle').innerText = action === 'RECEIVE' ? '📥 Xác Nhận Nhập Hàng' : '🚫 Xác Nhận Hủy Nhập';
  document.getElementById('opReceiptReasonWrap').classList.toggle('hidden', action === 'RECEIVE');
  document.getElementById('opReceiptReason').value = '';
  document.getElementById('operationOrderReceiptModal').classList.remove('hidden');
}
function closeOperationOrderReceiptActionModal() {
  document.getElementById('operationOrderReceiptModal').classList.add('hidden');
  currentReceiptActionOrderId = null;
  currentReceiptActionType = null;
}
async function confirmOperationOrderReceiptAction() {
  const actionType = currentReceiptActionType;
  const itemId = currentReceiptActionOrderId;
  if (!actionType || !itemId) return;
  const reason = document.getElementById('opReceiptReason').value.trim();
  if (actionType === 'CANCEL' && !reason) return alert('Vui lòng nhập lý do hủy nhập!');
  const urlAction = actionType === 'RECEIVE' ? 'receive-goods' : 'cancel-receipt';
  let result;
  try {
    result = await callRecordAction('operationOrders', itemId, urlAction, actionType === 'CANCEL' ? { reason } : {});
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.operationOrders.findIndex(o => o.id === result.item.id);
  if (idx !== -1) DB.operationOrders[idx] = result.item;
  logSystemAction(OPERATION_KIND_META.operationOrders.logModule, actionType === 'RECEIVE' ? 'RECEIVE_GOODS' : 'CANCEL_RECEIPT',
    `${actionType === 'RECEIVE' ? 'Xác nhận nhập hàng' : 'Hủy nhập'} đơn hàng [${result.item.code}]`, 'SUCCESS', result.item.code);
  closeOperationOrderReceiptActionModal();
  renderOperationList('operationOrders');
  if (activeOperationOrderSubTab === 'REPORT') renderOperationOrderReport();
  if (activeOperationOrderSubTab === 'RECEIPT') renderOperationOrderReceiptApprovalTab();
  alert(actionType === 'RECEIVE' ? '✅ Đã xác nhận nhập hàng!' : '✅ Đã hủy nhập đơn hàng!');
}

// ==========================================
// VẬN HÀNH > ĐƠN HÀNG > "🧾 Duyệt Nhập/Hủy Đơn Hàng" (đợt "Duyệt Nhập/Hủy Đơn Hàng tập trung") — sub-tab
// MỚI gộp CẢ đơn HO lẫn Siêu Thị đang AWAITING_RECEIPT vào 1 bảng, phân quyền theo operationOrderReceiptManage
// (canManageOperationOrderReceiptClient() — KHÔNG còn dùng chung quần thể duyệt/từ chối nội bộ, xem chú
// thích đầy đủ ở đó). Tái dùng NGUYÊN modal + action xử lý đã có sẵn (openOperationOrderReceiptActionModal()/
// confirmOperationOrderReceiptAction()) — chỉ thêm nơi TRIGGER mới (trước đây chỉ trigger được qua dropdown
// "Khác" ở danh sách STORE/HO, giờ gỡ khỏi đó — xem buildOperationRowHTML() — chuyển hẳn sang đây).
// ==========================================
function renderOperationOrderReceiptApprovalTab() {
  const tbody = document.getElementById('opOrderReceiptTableBody');
  if (!tbody) return;
  // LỖI ĐÃ VÁ (re-audit lần 9, mức TB — "Thiếu chặn tự duyệt ở receiveOperationOrderGoods/
  // cancelOperationOrderReceipt"): mirror đúng assertNotSelfHandlingOperationOrderReceipt()
  // (lib/recordActions.js) — người TẠO đơn hàng không được tự xác nhận/hủy nhập hàng của chính mình,
  // KHÔNG có ngoại lệ admin (cùng chính sách "không tự duyệt ở TẤT CẢ module").
  const visible = DB.operationOrders.filter(o => o.status === 'AWAITING_RECEIPT' && o.creator !== currentUser.username && canManageOperationOrderReceiptClient(o));

  // Ô lọc vị trí — CHỈ đổ đúng các vị trí (HO/tên siêu thị) đang THỰC SỰ có hồ sơ nhìn thấy được (không
  // đổ cứng toàn bộ DB.depts + 'HO': quyền operationOrderReceiptManage có thể chỉ cấp 1-2 mục cụ thể,
  // đổ cứng sẽ hiện cả những lựa chọn không bao giờ có kết quả).
  const locEl = document.getElementById('filterLocationOperationOrderReceipt');
  const keyOf = (o) => (o.orderLocationType === 'HO' ? 'HO' : o.dept);
  const locKeys = [...new Set(visible.map(keyOf))];
  const prevVal = locEl.value;
  locEl.innerHTML = '<option value="">— Tất cả —</option>' + locKeys.map(k =>
    `<option value="${escapeHtml(k)}">${k === 'HO' ? '🏢 HO' : '🏬 ' + escapeHtml(k)}</option>`).join('');
  locEl.value = locKeys.includes(prevVal) ? prevVal : '';

  const list = locEl.value ? visible.filter(o => keyOf(o) === locEl.value) : visible;

  tbody.innerHTML = list.length ? list.map(o => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-cyan-800">${escapeHtml(o.code)}</td>
      <td class="border p-2">${escapeHtml(o.title)}</td>
      <td class="border p-2">${escapeHtml(o.supplier || '')}</td>
      <td class="border p-2">${escapeHtml(o.poNumber || '')}</td>
      <td class="border p-2">${o.orderLocationType === 'HO' ? '🏢 HO' : `🏬 ${escapeHtml(o.dept)}`}</td>
      <td class="border p-2 text-right font-bold">${formatMoneyDisplay(o.amount)}</td>
      <td class="border p-2 text-center whitespace-nowrap">
        <button data-op="openOperationOrderReceiptActionModal" data-id="${o.id}" data-action="RECEIVE" class="px-2 py-1 bg-emerald-600 text-white rounded text-xs font-bold hover:opacity-90 mr-1">📥 Nhập Hàng</button>
        <button data-op="openOperationOrderReceiptActionModal" data-id="${o.id}" data-action="CANCEL" class="px-2 py-1 bg-red-600 text-white rounded text-xs font-bold hover:opacity-90">🚫 Hủy Nhập</button>
      </td>
    </tr>
  `).join('') : `<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">Không có đơn hàng nào đang chờ nhập/hủy nhập thuộc phạm vi được cấp cho bạn.</td></tr>`;
  // Nút "🔄 Làm Mới" (11/2026) — xem refreshOperationOrderReceiptApprovalTab() ngay dưới.
  moduleRefreshLastUpdatedLabel('opReceiptLastUpdated');
}
function onOperationOrderReceiptFilterChange() { renderOperationOrderReceiptApprovalTab(); }
async function refreshOperationOrderReceiptApprovalTab() {
  await refreshModuleScreen(document.getElementById('opReceiptRefreshBtn'), renderOperationOrderReceiptApprovalTab);
  moduleRefreshLastUpdatedLabel('opReceiptLastUpdated');
}

// ==========================================
// VẬN HÀNH > ĐƠN HÀNG > "📊 Báo Cáo" — sub-tab bên trong chính màn Đơn Hàng (setOperationOrderSubTab()
// ở đầu file), KHÔNG gộp vào module "Báo Cáo" top-level riêng (đúng yêu cầu người dùng). RÚT GỌN
// (11/2026, người dùng yêu cầu 2 lượt liên tiếp "bỏ hết đi, chỉ để lại trạng thái tổng/chờ phê duyệt/đã
// phê duyệt/bị từ chối thôi") — chỉ còn 3 khối thẻ trạng thái (Tổng Chuỗi/Siêu Thị/HO), KHÔNG còn số
// tiền/biểu đồ theo tháng/bảng theo siêu thị như bản trước.
// ==========================================
function onOperationOrderReportFilterChange() { renderOperationOrderReport(); }

// Tính bộ số liệu tóm tắt (đếm theo trạng thái) cho 1 tập đơn hàng ĐÃ LỌC sẵn — tách thành hàm riêng
// (đợt "Tách Đơn Hàng Siêu Thị/HO", mục 2 yêu cầu người dùng: cần TÁI SỬ DỤNG đúng 1 logic này cho 3 lát
// cắt khác nhau — Tổng Chuỗi/Siêu Thị/HO — thay vì lặp lại 3 lần).
// "Đã phê duyệt" = đã qua xong bước duyệt (bất kể giai đoạn nhập hàng sau đó ra sao) — AWAITING_RECEIPT/
// RECEIVED/RECEIPT_CANCELLED đều tính, vì cả 3 đều ĐÃ được duyệt (hồ sơ CŨ từ trước khi tắt luồng Nhập
// Hàng — xem "Đặt Hàng NCC: dừng hẳn ở APPROVED"); APPROVED là trạng thái DUY NHẤT mọi đơn MỚI duyệt
// xong dừng lại từ nay. "Chưa phê duyệt" = còn trong vòng xử lý (PENDING/DRAFT) — KHÔNG gộp REJECTED
// vào đây (bị từ chối là 1 kết quả đã CHỐT, không phải "chưa xong"), đếm riêng ở thẻ Bị Từ Chối để
// không lẫn 2 khái niệm. Dùng chung OP_ORDER_APPROVED_FAMILY này cho CẢ thẻ dashboard "Đã Phê Duyệt" ở
// renderOperationList() lẫn báo cáo ở đây — 1 nguồn sự thật duy nhất, không định nghĩa lại 2 nơi.
const OP_ORDER_APPROVED_FAMILY = new Set(['APPROVED', 'AWAITING_RECEIPT', 'RECEIVED', 'RECEIPT_CANCELLED']);
function computeOperationOrderReportStats(list) {
  const approvedOrders = list.filter(o => OP_ORDER_APPROVED_FAMILY.has(o.status));
  const notYetApprovedOrders = list.filter(o => o.status === 'PENDING' || o.status === 'DRAFT');
  const rejectedOrders = list.filter(o => o.status === 'REJECTED');
  return { total: list.length, approvedOrders, notYetApprovedOrders, rejectedOrders };
}
function buildOpOrderSummaryCardsHTML(stats, extraCards) {
  const cards = [
    { label: 'Tổng Số Đơn', value: stats.total, colorClass: 'text-blue-700' },
    { label: 'Đã Phê Duyệt', value: stats.approvedOrders.length, colorClass: 'text-green-700' },
    { label: 'Chưa Phê Duyệt', value: stats.notYetApprovedOrders.length, colorClass: 'text-yellow-700' },
    { label: 'Bị Từ Chối', value: stats.rejectedOrders.length, colorClass: 'text-red-700' },
    ...(extraCards || [])
  ];
  return cards.map(c => `
    <div class="border rounded-lg p-2 text-center bg-white">
      <div class="text-[11px] text-gray-500 font-semibold">${escapeHtml(c.label)}</div>
      <div class="text-lg font-bold ${c.colorClass}">${c.value.toLocaleString('vi-VN')}</div>
    </div>
  `).join('');
}
function renderOperationOrderReport() {
  const summaryEl = document.getElementById('opOrderReportSummaryCards');
  if (!summaryEl) return;
  const fromDate = document.getElementById('opReportFromDateOperationOrder')?.value || '';
  const toDate = document.getElementById('opReportToDateOperationOrder')?.value || '';
  const locationFilter = document.getElementById('opReportFilterLocation')?.value || '';

  // Cùng phạm vi Xem với Danh Sách (canView — chính người tạo/admin/approver theo mức giá trị của ĐÚNG
  // hồ sơ đó), KHÔNG đọc thẳng DB.operationOrders để tránh lộ số liệu của hồ sơ người dùng này vốn
  // không được xem. Báo Cáo giờ luôn hiện CẢ Siêu Thị lẫn HO (không lọc theo sub-tab đang mở của Danh
  // Sách như trước — đúng yêu cầu "Tổng Chuỗi" phải gộp cả 2 loại).
  const canView = (o) => currentUser.perms?.admin || currentUser.perms?.operationOrderReportView || o.creator === currentUser.username || isApproverForDeptWorkflow(resolveOperationOrderWorkflowConfigForItemClient(o), currentUser.username, operationOrderStoreApproverFilterFor(o));
  const scoped = (DB.operationOrders || []).filter(canView);
  populateOperationOrderLocationOptions(scoped, 'opReportFilterLocation');

  // Khoảng ngày áp theo NGÀY TẠO đơn (createdAt) — cùng field/quy ước lọc "Từ Ngày/Đến Ngày" ở Danh Sách
  // (isInDateRange()), xác định phạm vi ĐƠN HÀNG đưa vào báo cáo; việc nhóm "theo tháng" bên dưới lại
  // dùng approvedAt/receivedAt riêng của từng nhóm (thời điểm đúng của sự kiện đang đếm — 1 đơn tạo
  // trong khoảng ngày lọc nhưng được duyệt/nhập hàng ở tháng khác vẫn lên đúng tháng đó, không gộp nhầm
  // vào tháng tạo đơn).
  const filtered = scoped.filter(o => {
    if (!isInDateRange(o.createdAt, fromDate, toDate)) return false;
    if (locationFilter && (o.receivingLocationName || '') !== locationFilter) return false;
    return true;
  });
  const locationTypeOf = (o) => (o.orderLocationType === 'STORE' ? 'STORE' : 'HO');
  const storeOrders = filtered.filter(o => locationTypeOf(o) === 'STORE');
  const hoOrders = filtered.filter(o => locationTypeOf(o) === 'HO');

  // "Tổng Chuỗi" — TOÀN BỘ đơn hàng đã lọc (Siêu Thị + HO gộp lại), giữ đúng ý nghĩa/id các thẻ cũ trước
  // đợt tách (không đổi hành vi màn hình trước đây, chỉ thêm 2 khối con Siêu Thị/HO bên dưới).
  const chainStats = computeOperationOrderReportStats(filtered);
  // ĐÃ BỎ TOÀN BỘ (11/2026, theo yêu cầu người dùng 2 lượt liên tiếp — "bỏ hết đi, chỉ để lại trạng thái
  // tổng/chờ phê duyệt/đã phê duyệt/bị từ chối thôi"): 3 thẻ Chờ Nhập Hàng/Đã Nhập Hàng/Đã Hủy Nhập, 2 ô
  // Tổng Giá Trị Đơn Đã Phê Duyệt/Đã Nhập Hàng, 2 biểu đồ "Theo Tháng", bảng "📍 Số Đơn Theo Từng Siêu
  // Thị" — TẤT CẢ đều xoay quanh luồng Nhập/Hủy Hàng đã TẮT HẲN từ đợt "Đặt Hàng NCC: dừng hẳn ở
  // APPROVED" (không còn thao tác nào tạo RECEIVED/AWAITING_RECEIPT/RECEIPT_CANCELLED mới nữa) hoặc hiện
  // số tiền không còn người dùng cần xem ở màn báo cáo rút gọn này. Chỉ còn ĐÚNG 3 khối thẻ trạng thái
  // (Tổng Chuỗi/Siêu Thị/HO), mỗi khối 4 thẻ: Tổng Số Đơn/Đã Phê Duyệt/Chưa Phê Duyệt/Bị Từ Chối.
  summaryEl.innerHTML = buildOpOrderSummaryCardsHTML(chainStats, []);

  const storeStats = computeOperationOrderReportStats(storeOrders);
  const hoStats = computeOperationOrderReportStats(hoOrders);
  const storeSummaryEl = document.getElementById('opOrderReportStoreSummaryCards');
  if (storeSummaryEl) storeSummaryEl.innerHTML = buildOpOrderSummaryCardsHTML(storeStats, []);
  const hoSummaryEl = document.getElementById('opOrderReportHOSummaryCards');
  if (hoSummaryEl) hoSummaryEl.innerHTML = buildOpOrderSummaryCardsHTML(hoStats, []);
}

// ==========================================
// VẬN HÀNH > "SIÊU THỊ" > BÁO CÁO — tổng hợp tiến độ nhanh/chậm theo từng hồ sơ Mở mới/Sửa chữa.
// ==========================================
// Tách riêng phần dựng "computed" (danh sách hồ sơ ĐÃ áp dụng 3 filter cấp hồ sơ: Loại Hồ Sơ/Tiến Độ/Từ
// Khóa, mỗi phần tử kèm sẵn items[] = toàn bộ công việc của hồ sơ đó) khỏi renderOperationStoreReport()
// — VHST-7: dùng CHUNG cho CẢ bảng rollup cấp hồ sơ, khối thống kê/cảnh báo cấp công việc (VHST-6) LẪN
// bảng "📋 Tổng Quan Toàn Bộ Công Việc" mới + xuất Excel của bảng đó (buildOperationStoreReportOverviewRows()
// ngay dưới) — ĐÚNG 1 nguồn sự thật cho "tập hồ sơ đang xem", tránh lệch nhau giữa các khối trong cùng 1
// tab Báo Cáo.
// "Hồ Sơ" — chọn ĐÚNG 1 hồ sơ để xem riêng toàn bộ báo cáo (theo yêu cầu người dùng "bổ sung lọc theo hồ
// sơ") — khác hẳn "Từ Khóa" (chỉ tìm GẦN ĐÚNG theo mã/tên, có thể khớp nhiều hồ sơ cùng lúc). Value dạng
// "<kind>::<id>" (id đơn lẻ không đủ phân biệt operationStoreOpenings/operationRepairs). Gọi lại mỗi lần
// renderOperationStoreReport() chạy (đổi Loại Hồ Sơ/mở tab Báo Cáo) để danh sách luôn khớp hồ sơ hiện có
// — giữ nguyên lựa chọn đang chọn nếu vẫn còn hợp lệ sau khi đổi Loại Hồ Sơ.
function populateOpReportFilterRecordOptions() {
  const sel = document.getElementById('opReportFilterRecord');
  if (!sel) return;
  const filterKind = document.getElementById('opReportFilterKind')?.value || '';
  const current = sel.value;
  let list = [];
  if (!filterKind || filterKind === 'operationStoreOpenings') list.push(...(DB.operationStoreOpenings || []).map(o => ({ kind: 'operationStoreOpenings', item: o })));
  if (!filterKind || filterKind === 'operationRepairs') list.push(...(DB.operationRepairs || []).map(o => ({ kind: 'operationRepairs', item: o })));
  const optionsHTML = list.map(r => {
    const value = `${r.kind}::${r.item.id}`;
    const label = `${r.item.code} — ${OPERATION_KIND_META[r.kind].titleField(r.item)}`;
    return `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`;
  }).join('');
  sel.innerHTML = `<option value="">-- Tất cả hồ sơ --</option>${optionsHTML}`;
  if (list.some(r => `${r.kind}::${r.item.id}` === current)) sel.value = current;
}
function buildOperationStoreReportComputed() {
  const filterKind = document.getElementById('opReportFilterKind')?.value || '';
  const filterRecord = document.getElementById('opReportFilterRecord')?.value || '';
  const filterProgress = document.getElementById('opReportFilterProgress')?.value || '';
  const keyword = (document.getElementById('opReportFilterKeyword')?.value || '').trim().toLowerCase();

  let rows = [
    ...(DB.operationStoreOpenings || []).map(o => ({ kind: 'operationStoreOpenings', item: o })),
    ...(DB.operationRepairs || []).map(o => ({ kind: 'operationRepairs', item: o }))
  ];
  if (filterKind) rows = rows.filter(r => r.kind === filterKind);
  if (filterRecord) rows = rows.filter(r => `${r.kind}::${r.item.id}` === filterRecord);
  if (keyword) rows = rows.filter(({ kind, item: o }) => matchesKeywordFields([o.code, OPERATION_KIND_META[kind].titleField(o), o.dept, o.creatorName, o.creator, o.supplier, o.note, o.personInChargeName, ...customDataSearchValues(o.customData)], keyword));

  return rows.map(({ kind, item: o }) => {
    const items = getOperationWorkItemsForRecord(kind, o.id);
    const total = items.length;
    const done = items.filter(w => w.status === 'DA_NGHIEM_THU').length;
    const doing = items.filter(w => w.status === 'DANG_THUC_HIEN' || w.status === 'DANG_NGHIEM_THU').length;
    const notStarted = items.filter(w => w.status === 'CHUA_BAT_DAU').length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    let progressKey = 'ON_TIME', progressLabel = '🟢 Đúng tiến độ';
    if (total > 0 && done === total) { progressKey = 'DONE'; progressLabel = '✅ Đã hoàn thành'; }
    else {
      // VHST-6: dùng ĐÚNG computeOperationWorkItemDeadlineStatus() (ĐÚNG 1 nguồn sự thật, cùng hàm dựng
      // thống kê/cảnh báo cấp công việc ngay dưới) thay vì tự parse `new Date(w.deadline) < today` trực
      // tiếp như trước (parse theo UTC, có thể lệch 1 ngày tuỳ múi giờ server — xem parseISODateOnly()).
      const overdue = items.some(w => {
        const st = computeOperationWorkItemDeadlineStatus(w);
        return st === 'QUA_HAN_CHUA_BAT_DAU' || st === 'QUA_HAN_CHUA_XONG';
      });
      if (overdue) { progressKey = 'LATE'; progressLabel = '🔴 Chậm tiến độ'; }
    }
    return { kind, o, items, total, done, doing, notStarted, pct, progressKey, progressLabel };
  }).filter(r => !filterProgress || r.progressKey === filterProgress);
}
function resetOpStoreReportFilters() {
  document.getElementById('opReportFilterKind').value = '';
  document.getElementById('opReportFilterRecord').value = '';
  document.getElementById('opReportFilterProgress').value = '';
  document.getElementById('opReportFilterKeyword').value = '';
  renderOperationStoreReport();
}
// "👁️ Xem Nhanh" (9/2026, theo yêu cầu người dùng) — bấm vào số liệu Tổng CV/Đã Nghiệm Thu/Đang Thực
// Hiện/Chưa Bắt Đầu ở bảng dưới đây mở modal #operationWorkItemQuickViewModal, liệt kê ĐÚNG các công
// việc thuộc nhóm vừa bấm (tiến độ + trạng thái + người thực hiện) — không cần mở "Xem/Lập Danh Mục Đầu
// Tư" đầy đủ chỉ để xem nhanh. filterKey: 'ALL' | 'DA_NGHIEM_THU' | 'DOING' (gộp DANG_THUC_HIEN +
// DANG_NGHIEM_THU, khớp đúng cách r.doing tính ở buildOperationStoreReportComputed()) | 'CHUA_BAT_DAU'.
const OPERATION_QUICK_VIEW_FILTER_LABELS = {
  ALL: 'Tất cả công việc', DA_NGHIEM_THU: 'Đã nghiệm thu', DOING: 'Đang thực hiện', CHUA_BAT_DAU: 'Chưa bắt đầu'
};
function openOperationWorkItemQuickViewModal(kind, recordId, filterKey) {
  const o = (DB[kind] || []).find(x => x.id === recordId);
  if (!o) return;
  const meta = OPERATION_KIND_META[kind];
  const allItems = getOperationWorkItemsForRecord(kind, recordId);
  const items = filterKey === 'ALL' ? allItems
    : filterKey === 'DOING' ? allItems.filter(w => w.status === 'DANG_THUC_HIEN' || w.status === 'DANG_NGHIEM_THU')
    : allItems.filter(w => w.status === filterKey);

  document.getElementById('operationWorkItemQuickViewModalTitle').textContent =
    `👁️ ${OPERATION_QUICK_VIEW_FILTER_LABELS[filterKey] || filterKey} — ${meta.titleField(o)} (${o.code})`;

  const tbody = document.getElementById('operationWorkItemQuickViewModalBody');
  tbody.innerHTML = items.length ? items.map(w => {
    const assignedTo = (Array.isArray(w.assignedToName) ? w.assignedToName : (w.assignedToName ? [w.assignedToName] : [])).join(', ');
    return `<tr class="hover:bg-gray-50">
      <td class="border p-1.5">${escapeHtml(w.title)}</td>
      <td class="border p-1.5">${operationWorkItemStatusBadge(w.status)}</td>
      <td class="border p-1.5">${escapeHtml(assignedTo || '(chưa gán)')}</td>
      <td class="border p-1.5">${w.deadline ? new Date(w.deadline).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''}</td>
    </tr>`;
  }).join('') : `<tr><td colspan="4" class="text-center p-4 text-gray-400 italic">Không có công việc nào trong nhóm này.</td></tr>`;

  document.getElementById('operationWorkItemQuickViewModal').classList.remove('hidden');
}
function closeOperationWorkItemQuickViewModal() {
  document.getElementById('operationWorkItemQuickViewModal').classList.add('hidden');
}

// Tab con của QLDA → Báo Cáo — cơ chế dùng chung, xem PANE_GROUPS ở core.js.
PANE_GROUPS.opStoreReport = {
  barId: 'opStoreReportPaneBar', rootId: 'opStoreReportPanel', tab: () => activeOperationStoreSubTab,
  panes: { REPORT: [['OVERDUE', '⏰ Quá Hạn'], ['RECORDS', '📊 Theo Hồ Sơ'], ['ITEMS', '📋 Toàn Bộ Công Việc']] }
};
function renderOperationStoreReport() {
  const tbody = document.getElementById('operationStoreReportTableBody');
  if (!tbody) return;
  renderPaneBar('opStoreReport');
  populateOpReportFilterRecordOptions();
  const computed = buildOperationStoreReportComputed();

  // VHST-6: thống kê + cảnh báo CẤP CÔNG VIỆC (item-level), TÁCH RIÊNG "quá hạn chưa bắt đầu" khỏi "quá
  // hạn chưa hoàn thành" (yêu cầu người dùng) — tính trên ĐÚNG tập hồ sơ đang hiển thị (đã áp dụng filter
  // ở trên), không phải toàn bộ dữ liệu chưa lọc. Giữ nguyên bảng rollup cấp HỒ SƠ bên dưới không đổi.
  renderOperationStoreReportItemStats(computed);
  // VHST-7: bảng "📋 Tổng Quan Toàn Bộ Công Việc" — liệt kê TỪNG công việc (không rollup theo hồ sơ như
  // bảng dưới), xem chú thích đầy đủ ở renderOperationStoreReportOverview().
  renderOperationStoreReportOverview(computed);

  if (!computed.length) {
    tbody.innerHTML = `<tr><td colspan="10" class="text-center p-6 text-gray-500 italic">Không có dữ liệu phù hợp.</td></tr>`;
    return;
  }
  tbody.innerHTML = computed.map(r => {
    const meta = OPERATION_KIND_META[r.kind];
    const kindLabel = r.kind === 'operationStoreOpenings' ? 'Mở mới' : 'Sửa chữa';
    return `<tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-cyan-800">${escapeHtml(r.o.code)}</td>
      <td class="border p-2">${kindLabel}</td>
      <td class="border p-2">${escapeHtml(meta.titleField(r.o))}</td>
      <td class="border p-2">${operationEstimateStatusBadge(r.o)}</td>
      <td class="border p-2 text-center"><button type="button" data-op="openOperationWorkItemQuickViewModal" data-kind="${r.kind}" data-id="${r.o.id}" data-filter="ALL" class="font-bold text-cyan-700 hover:underline">${r.total}</button></td>
      <td class="border p-2 text-center"><button type="button" data-op="openOperationWorkItemQuickViewModal" data-kind="${r.kind}" data-id="${r.o.id}" data-filter="DA_NGHIEM_THU" class="font-bold text-green-700 hover:underline">${r.done}</button></td>
      <td class="border p-2 text-center"><button type="button" data-op="openOperationWorkItemQuickViewModal" data-kind="${r.kind}" data-id="${r.o.id}" data-filter="DOING" class="font-bold text-blue-700 hover:underline">${r.doing}</button></td>
      <td class="border p-2 text-center"><button type="button" data-op="openOperationWorkItemQuickViewModal" data-kind="${r.kind}" data-id="${r.o.id}" data-filter="CHUA_BAT_DAU" class="font-bold text-gray-700 hover:underline">${r.notStarted}</button></td>
      <td class="border p-2 text-center font-bold">${r.pct}%</td>
      <td class="border p-2">${r.progressLabel}</td>
    </tr>`;
  }).join('');
}

// VHST-6: khối "Thống Kê Quá Hạn Theo Công Việc" ở đầu tab Báo Cáo — 4 ô đếm số lượng theo ĐÚNG 4 trạng
// thái computeOperationWorkItemDeadlineStatus() trả về, + 2 bảng "cảnh báo" liệt kê TỪNG công việc cụ thể
// đang quá hạn (đúng yêu cầu người dùng "thống kê ĐƯỢC ... cảnh báo ĐƯỢC" — không chỉ đếm số mà còn chỉ
// rõ công việc nào). computed = mảng đã tính sẵn ở renderOperationStoreReport() (mỗi phần tử có sẵn
// items[] của hồ sơ đó, ĐÃ áp dụng filter hiện tại — thống kê/cảnh báo luôn khớp đúng tập hồ sơ đang xem).
function renderOperationStoreReportItemStats(computed) {
  const statsBox = document.getElementById('operationWorkItemDeadlineStatsBox');
  const warnBox = document.getElementById('operationWorkItemDeadlineWarningBox');
  if (!statsBox || !warnBox) return;
  const counts = { HOAN_THANH: 0, QUA_HAN_CHUA_BAT_DAU: 0, QUA_HAN_CHUA_XONG: 0, DUNG_TIEN_DO: 0 };
  const notStartedRows = [], notFinishedRows = [];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  computed.forEach(r => {
    const kindLabel = r.kind === 'operationStoreOpenings' ? 'Mở mới' : 'Sửa chữa';
    (r.items || []).forEach(w => {
      const st = computeOperationWorkItemDeadlineStatus(w);
      counts[st] = (counts[st] || 0) + 1;
      if (st === 'QUA_HAN_CHUA_BAT_DAU' || st === 'QUA_HAN_CHUA_XONG') {
        const deadlineDate = parseISODateOnly(w.deadline);
        const overdueDays = deadlineDate ? Math.floor((today.getTime() - deadlineDate.getTime()) / 86400000) : null;
        const row = { code: r.o.code, kindLabel, title: w.title, deadline: w.deadline, overdueDays };
        (st === 'QUA_HAN_CHUA_BAT_DAU' ? notStartedRows : notFinishedRows).push(row);
      }
    });
  });

  statsBox.innerHTML = `
    <div class="bg-red-50 border border-red-200 rounded-lg p-3">
      <div class="text-2xl font-bold text-red-700">${counts.QUA_HAN_CHUA_BAT_DAU}</div>
      <div class="text-xs font-semibold text-red-600">🔴 Quá hạn — Chưa bắt đầu</div>
    </div>
    <div class="bg-orange-50 border border-orange-200 rounded-lg p-3">
      <div class="text-2xl font-bold text-orange-700">${counts.QUA_HAN_CHUA_XONG}</div>
      <div class="text-xs font-semibold text-orange-600">🟠 Quá hạn — Chưa hoàn thành</div>
    </div>
    <div class="bg-green-50 border border-green-200 rounded-lg p-3">
      <div class="text-2xl font-bold text-green-700">${counts.DUNG_TIEN_DO}</div>
      <div class="text-xs font-semibold text-green-600">🟢 Đúng tiến độ</div>
    </div>
    <div class="bg-emerald-50 border border-emerald-200 rounded-lg p-3">
      <div class="text-2xl font-bold text-emerald-700">${counts.HOAN_THANH}</div>
      <div class="text-xs font-semibold text-emerald-600">✅ Hoàn thành</div>
    </div>
  `;

  const buildWarnTableHTML = (rowsArr, emptyMsg) => rowsArr.length ? `
    <div class="overflow-x-auto">
      <table class="w-full border-collapse border text-xs bg-white">
        <thead><tr class="bg-gray-100 text-left text-gray-700">
          <th class="border p-1.5">Mã Hồ Sơ</th><th class="border p-1.5">Loại</th><th class="border p-1.5">Công Việc</th>
          <th class="border p-1.5">Hạn</th><th class="border p-1.5 text-center">Số Ngày Quá Hạn</th>
        </tr></thead>
        <tbody>${rowsArr.map(r => `<tr class="hover:bg-gray-50 border-b">
          <td class="border p-1.5 font-mono font-bold text-cyan-800">${escapeHtml(r.code)}</td>
          <td class="border p-1.5">${escapeHtml(r.kindLabel)}</td>
          <td class="border p-1.5">${escapeHtml(r.title)}</td>
          <td class="border p-1.5">${r.deadline ? new Date(r.deadline).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''}</td>
          <td class="border p-1.5 text-center font-bold">${r.overdueDays != null ? r.overdueDays : ''}</td>
        </tr>`).join('')}</tbody>
      </table>
    </div>` : `<p class="text-xs text-gray-400 italic p-2">${emptyMsg}</p>`;

  warnBox.innerHTML = `
    <div>
      <h4 class="font-bold text-red-700 text-sm mb-1">🔴 Cảnh Báo: Công Việc Quá Hạn — Chưa Bắt Đầu (${notStartedRows.length})</h4>
      ${buildWarnTableHTML(notStartedRows, 'Không có công việc nào quá hạn mà chưa bắt đầu.')}
    </div>
    <div class="mt-3">
      <h4 class="font-bold text-orange-700 text-sm mb-1">🟠 Cảnh Báo: Công Việc Quá Hạn — Chưa Hoàn Thành (${notFinishedRows.length})</h4>
      ${buildWarnTableHTML(notFinishedRows, 'Không có công việc nào quá hạn mà chưa hoàn thành.')}
    </div>
  `;
}

// VHST-7: "Trong báo cáo phải có một báo cáo tổng quan về TẤT CẢ các công việc đang thực hiện, trạng thái
// liên quan, chậm, tiến độ, chờ nghiệm thu, nghiệm thu, hoàn thành và xuất được ra file excel để xem tổng
// thể" — khác 2 khối phía trên (rollup cấp HỒ SƠ / cảnh báo CHỈ liệt kê việc quá hạn), khối này liệt kê
// CẤP CÔNG VIỆC, MỌI công việc (gốc lẫn con, bất kể trạng thái) của TẤT CẢ hồ sơ đang hiển thị — đúng 1
// dòng = 1 công việc, kèm cả trạng thái công việc THẬT (enum status) LẪN trạng thái hạn (overlay VHST-6,
// computeOperationWorkItemDeadlineStatus()) để xem được cả 2 góc cùng lúc (VD 1 việc "Đang thực hiện"
// nhưng ĐÃ "Quá hạn — chưa hoàn thành"). 2 filter RIÊNG của khối này (Trạng Thái Công Việc/Trạng Thái
// Hạn, đọc trực tiếp DOM — mirror mức đơn giản của opReportFilterKind/Progress/Keyword đã có, KHÔNG thêm
// cơ chế lọc phức tạp hơn) áp dụng SAU 3 filter cấp hồ sơ đã lọc sẵn trong `computed` (đối số truyền vào,
// xem buildOperationStoreReportComputed()).
const OPERATION_WORK_ITEM_DEADLINE_STATUS_LABELS = {
  QUA_HAN_CHUA_BAT_DAU: '🔴 Quá hạn — Chưa bắt đầu', QUA_HAN_CHUA_XONG: '🟠 Quá hạn — Chưa hoàn thành',
  DUNG_TIEN_DO: '🟢 Đúng tiến độ', HOAN_THANH: '✅ Hoàn thành'
};
// Hàm build DÙNG CHUNG cho CẢ hiển thị (renderOperationStoreReportOverview()) LẪN xuất Excel
// (exportOperationStoreReportOverview()) — ĐÚNG 1 nguồn sự thật, đảm bảo file xuất LUÔN khớp đúng bảng
// đang xem trên màn hình (respecting MỌI filter đang áp dụng, cả 3 filter cấp hồ sơ lẫn 2 filter cấp
// công việc), không lệch nhau — mirror đúng tinh thần exportOperationWorkItems() (xuất đúng tập đang xem,
// không re-query server).
function buildOperationStoreReportOverviewRows(computed) {
  const filterStatus = document.getElementById('opReportItemFilterStatus')?.value || '';
  const filterDeadlineStatus = document.getElementById('opReportItemFilterDeadlineStatus')?.value || '';
  const rows = [];
  (computed || []).forEach(r => {
    const kindLabel = r.kind === 'operationStoreOpenings' ? 'Mở mới' : 'Sửa chữa';
    const recordTitle = OPERATION_KIND_META[r.kind].titleField(r.o);
    (r.items || []).forEach(w => {
      if (filterStatus && w.status !== filterStatus) return;
      const deadlineStatus = computeOperationWorkItemDeadlineStatus(w);
      if (filterDeadlineStatus && deadlineStatus !== filterDeadlineStatus) return;
      // Ngày nghiệm thu: item KHÔNG có field ngày riêng (acceptOperationWorkItem() chỉ set
      // acceptedBy/acceptedByName/acceptanceNote, xem lib/recordActions.js) — lấy time của lần
      // history action 'ACCEPTED' GẦN NHẤT (mirror cách computeOperationWorkItemProgressUpdateOverdueDays()
      // đọc history ở trên).
      let acceptedAt = '';
      if (w.status === 'DA_NGHIEM_THU' && Array.isArray(w.history)) {
        for (let i = w.history.length - 1; i >= 0; i--) {
          if (w.history[i] && w.history[i].action === 'ACCEPTED') { acceptedAt = w.history[i].time || ''; break; }
        }
      }
      rows.push({
        code: r.o.code, kindLabel, recordTitle, title: w.title,
        assignedToName: (Array.isArray(w.assignedToName) ? w.assignedToName : (w.assignedToName ? [w.assignedToName] : [])).join(', '),
        acceptorName: w.acceptorName || '',
        status: w.status, statusLabel: OPERATION_WORK_ITEM_STATUS_LABELS[w.status] || w.status || '',
        deadlineStatus, deadlineStatusLabel: OPERATION_WORK_ITEM_DEADLINE_STATUS_LABELS[deadlineStatus] || deadlineStatus,
        startDate: w.startDate || '', deadline: w.deadline || '', acceptedAt
      });
    });
  });
  return rows;
}
// D1 (11/2026, yêu cầu QA "1 Mã hồ sơ chỉ hiện 1 dòng tổng quan, khi click vào mới xổ ra danh sách các
// công việc con") — CHỈ đổi phần RENDER (gom `rows` phẳng theo `code` thành từng cụm, 1 dòng tổng quan +
// N dòng chi tiết ẩn mặc định), KHÔNG đụng buildOperationStoreReportOverviewRows() hay
// exportOperationStoreReportOverview() — file Xuất Excel vẫn xuất phẳng từng công việc như trước, đúng 1
// nguồn sự thật nhưng tách biệt 2 cách TRÌNH BÀY cho 2 mục đích khác nhau (xem trên web gọn >< đối chiếu
// trong Excel đủ dữ liệu).
function renderOperationStoreReportOverview(computed) {
  const tbody = document.getElementById('operationWorkItemOverviewTableBody');
  const countBox = document.getElementById('operationWorkItemOverviewCount');
  if (!tbody) return;
  const rows = buildOperationStoreReportOverviewRows(computed);
  if (countBox) countBox.innerText = `Tổng ${rows.length} công việc`;
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="11" class="text-center p-6 text-gray-500 italic">Không có công việc nào phù hợp.</td></tr>`;
    return;
  }
  const groups = new Map(); // code -> { recordTitle, rows: [] }, giữ thứ tự xuất hiện trong `rows`
  rows.forEach((row) => {
    if (!groups.has(row.code)) groups.set(row.code, { recordTitle: row.recordTitle, rows: [] });
    groups.get(row.code).rows.push(row);
  });
  tbody.innerHTML = [...groups.entries()].map(([code, g]) => {
    const total = g.rows.length;
    const done = g.rows.filter(r => r.status === 'DA_NGHIEM_THU').length;
    const doing = g.rows.filter(r => r.status === 'DANG_THUC_HIEN' || r.status === 'DANG_NGHIEM_THU').length;
    const notStarted = g.rows.filter(r => r.status === 'CHUA_BAT_DAU').length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    const groupKey = escapeHtml(code);
    const summaryRow = `<tr class="hover:bg-gray-50 border-b bg-gray-50/60 font-semibold cursor-pointer" data-op="toggleOperationReportGroup" data-arg0="${groupKey}">
        <td class="border p-1.5 text-center text-gray-500" data-group-arrow="${groupKey}">▸</td>
        <td class="border p-1.5 font-mono font-bold text-cyan-800">${groupKey}</td>
        <td class="border p-1.5" colspan="2">${escapeHtml(g.recordTitle)}</td>
        <td class="border p-1.5" colspan="2">Tổng ${total} CV — ✅ ${done} · 🔵 ${doing} · ⚪ ${notStarted}</td>
        <td class="border p-1.5" colspan="5">Tiến độ: <b>${pct}%</b></td>
      </tr>`;
    const detailRows = g.rows.map(row => `<tr class="hover:bg-gray-50 border-b hidden" data-group="${groupKey}">
        <td class="border p-1.5"></td>
        <td class="border p-1.5 font-mono text-cyan-700">${escapeHtml(row.code)}</td>
        <td class="border p-1.5">${escapeHtml(row.recordTitle)}</td>
        <td class="border p-1.5">${escapeHtml(row.title)}</td>
        <td class="border p-1.5">${escapeHtml(row.assignedToName)}</td>
        <td class="border p-1.5">${escapeHtml(row.acceptorName)}</td>
        <td class="border p-1.5">${operationWorkItemStatusBadge(row.status)}</td>
        <td class="border p-1.5 whitespace-nowrap">${escapeHtml(row.deadlineStatusLabel)}</td>
        <td class="border p-1.5">${row.startDate ? new Date(row.startDate).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''}</td>
        <td class="border p-1.5">${row.deadline ? new Date(row.deadline).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''}</td>
        <td class="border p-1.5">${escapeHtml(row.acceptedAt)}</td>
      </tr>`).join('');
    return summaryRow + detailRows;
  }).join('');
}
function toggleOperationReportGroup(code) {
  const tbody = document.getElementById('operationWorkItemOverviewTableBody');
  if (!tbody) return;
  const detailRows = tbody.querySelectorAll(`tr[data-group="${CSS.escape(code)}"]`);
  const arrowEl = tbody.querySelector(`[data-group-arrow="${CSS.escape(code)}"]`);
  const nowHidden = detailRows[0] ? detailRows[0].classList.contains('hidden') : false;
  detailRows.forEach(tr => tr.classList.toggle('hidden', !nowHidden));
  if (arrowEl) arrowEl.textContent = nowHidden ? '▾' : '▸';
}
function expandAllOperationReportGroups() {
  const tbody = document.getElementById('operationWorkItemOverviewTableBody');
  if (!tbody) return;
  tbody.querySelectorAll('tr[data-group]').forEach(tr => tr.classList.remove('hidden'));
  tbody.querySelectorAll('[data-group-arrow]').forEach(el => { el.textContent = '▾'; });
}
function collapseAllOperationReportGroups() {
  const tbody = document.getElementById('operationWorkItemOverviewTableBody');
  if (!tbody) return;
  tbody.querySelectorAll('tr[data-group]').forEach(tr => tr.classList.add('hidden'));
  tbody.querySelectorAll('[data-group-arrow]').forEach(el => { el.textContent = '▸'; });
}
// Nút "📥 Xuất Excel" của khối "Tổng Quan Toàn Bộ Công Việc" — cùng cơ chế downloadXlsxFromServer() đã
// dùng ở exportOperationWorkItems()/exportOperationEstimateItems(), KHÁC Ở CHỖ hàm đó xuất công việc của
// ĐÚNG 1 hồ sơ đang mở (currentWorkItemModalKind/RecordId), còn hàm này xuất TOÀN BỘ (mọi hồ sơ) đang
// hiển thị trên tab Báo Cáo, respecting ĐỦ 5 filter đang áp dụng (3 cấp hồ sơ + 2 cấp công việc) — đúng
// yêu cầu người dùng "xuất được ra file excel để xem tổng thể".
async function exportOperationStoreReportOverview() {
  const computed = buildOperationStoreReportComputed();
  const rows = buildOperationStoreReportOverviewRows(computed);
  if (!rows.length) return alert('Không có công việc nào phù hợp để xuất.');
  const columns = [
    { header: 'Mã Hồ Sơ', key: 'code', width: 14 }, { header: 'Loại', key: 'kindLabel', width: 10 },
    { header: 'Tên Hồ Sơ', key: 'recordTitle', width: 28 }, { header: 'Tên Công Việc', key: 'title', width: 30 },
    { header: 'Người Thực Hiện', key: 'assignedToName', width: 26 }, { header: 'Người Nghiệm Thu', key: 'acceptorName', width: 22 },
    { header: 'Trạng Thái Công Việc', key: 'statusLabel', width: 20 }, { header: 'Trạng Thái Hạn', key: 'deadlineStatusLabel', width: 24 },
    { header: 'Ngày Bắt Đầu', key: 'startDate', width: 14 }, { header: 'Hạn Chót', key: 'deadline', width: 14 },
    { header: 'Ngày Nghiệm Thu', key: 'acceptedAt', width: 20 }
  ];
  await downloadXlsxFromServer('Tong_Quan_Cong_Viec_Van_Hanh.xlsx', 'Tổng Quan Công Việc', columns, rows);
}

// ==========================================
// VẬN HÀNH — gắn sự kiện qua event delegation (CSP hardening theo yêu cầu team security: bỏ dần
// onclick/onchange/oninput/onsubmit inline, xem VERSION.md mục "CSP unsafe-inline"). Gắn ĐÚNG 1 LẦN lúc
// tải trang lên 6 "gốc ổn định" của module này (#vanHanhSection + 5 modal — modal nằm NGOÀI
// #vanHanhSection nên cần gốc riêng); các div/tbody con bên trong bị innerHTML lại liên tục (render lại
// danh sách/cây công việc) nhưng bản thân 6 gốc này KHÔNG BAO GIỜ bị thay thế nên listener gắn 1 lần vẫn
// bắt được phần tử sinh ra sau — tránh 2 lỗi thường gặp khi chuyển onXxx= sang addEventListener ở quy mô
// lớn: (1) quên gắn lại listener sau mỗi lần render lại danh sách -> nút im lặng, (2) gắn lại nhiều lần
// -> 1 cú bấm chạy hành động nhiều lần. KHÔNG đổi buildActionCell()/buildDashboardCardsHTML()/
// buildPaginationBoxHTML() (lib dùng chung ~15+ module khác, kể cả trong file này) — để lại cho đợt CSP
// riêng của phần dùng chung, không mở rộng phạm vi ngoài Vận Hành ở đợt này.
const OP_CLICK_ACTIONS = {
  setVanHanhSubTab: el => setVanHanhSubTab(el.dataset.tab),
  setOperationStoreSubTab: el => setOperationStoreSubTab(el.dataset.tab),
  // Bug thật phát hiện qua phản hồi người dùng thật (deploy v28.48): 5 nút sub-tab "Kiểm Soát Hàng Hóa"
  // (Ghi Nhận/Quầy Kệ/Hạn Sử Dụng/Ngưỡng Tồn/Đối Chiếu) dùng data-op="setVanHanhShelfSubTab" + data-tab,
  // nhưng hàm này CHƯA TỪNG được khai ở registry OP_CLICK_ACTIONS này (khác 3 anh em cùng khuôn ở trên) —
  // rơi vào nhánh fallback cspDispatchOp() chung (core.js), mà cspCollectArgs() chỉ đọc data-arg0/argN,
  // KHÔNG đọc data-tab, nên setVanHanhShelfSubTab() luôn nhận tab=undefined -> logic fallback nội bộ của
  // hàm tự chọn lại tab ĐẦU TIÊN được phép (RECORD) -> màn luôn bật về "Ghi Nhận" dù bấm nút nào. Xác nhận
  // lại bằng Playwright bấm THẬT vào nút (không gọi hàm trực tiếp) trước khi vá — không có lỗi CSP/JS nào
  // bị ném ra, chỉ là thiếu đăng ký. Đúng loại lỗi đã tự cảnh báo ở chú thích phía trên (OP_CLICK_ACTIONS).
  setVanHanhShelfSubTab: el => setVanHanhShelfSubTab(el.dataset.tab),
  // Kiểm Kê (📋, Phase 1 MVP, 11/2026) — CÙNG LỚP LỖI vừa nêu ở setVanHanhShelfSubTab ngay trên, phát
  // hiện qua audit chéo (agent độc lập bấm thử THẬT 8 nút sub-tab btnKkSub* trước khi merge, không chỉ
  // gọi setKiemKeSubTab() trực tiếp như test cũ): 8 nút data-op="setKiemKeSubTab" data-tab="..." ở
  // vanHanhSection.html cũng CHƯA đăng ký ở đây -> rơi fallback cspDispatchOp(), data-tab bị bỏ qua, tab
  // luôn nhận undefined -> cả 8 khung con đều ẩn, màn Kiểm Kê trống trơn khi bấm bất kỳ nút sub-tab nào.
  setKiemKeSubTab: el => setKiemKeSubTab(el.dataset.tab),
  addOperationOrderItemRow: () => addOperationOrderItemRow(),
  removeOperationOrderItemRow: el => removeOperationOrderItemRow(Number(el.dataset.idx)),
  toggleOperationOrderPoDetailsBox: el => toggleOperationOrderPoDetailsBox(el),
  openBosungEditModal: el => openBosungEditModal(el.dataset.kind, Number(el.dataset.id)),
  openOperationProcessModal: el => openOperationProcessModal(el.dataset.kind, Number(el.dataset.id)),
  viewOperationAttachment: (el, e) => { e.preventDefault(); viewOperationAttachment(el.dataset.kind, Number(el.dataset.id)); },
  closeOperationProcessModal: () => closeOperationProcessModal(),
  confirmProcessOperation: el => confirmProcessOperation(el.dataset.action),
  closeOperationEstimateModal: () => closeOperationEstimateModal(),
  // Mục "Danh mục đầu tư 2 cấp" — đọc dropdown "đây là danh mục con của..." (selEstimateNewItemParent,
  // xem populateEstimateNewItemParentSelect()) để biết dòng mới thêm là danh mục lớn hay con của ai.
  addOperationEstimateItemRow: () => {
    const sel = document.getElementById('selEstimateNewItemParent');
    addOperationEstimateItemRow(sel && sel.value ? Number(sel.value) : null);
  },
  removeOperationEstimateItemRow: el => removeOperationEstimateItemRow(Number(el.dataset.idx)),
  addOperationEstimateChildRow: el => addOperationEstimateChildRow(Number(el.dataset.idx)),
  openOperationEstimateModal: el => openOperationEstimateModal(el.dataset.kind, Number(el.dataset.id)),
  submitOperationEstimateForApproval: () => submitOperationEstimateForApproval(),
  resetOperationEstimateToDraft: () => resetOperationEstimateToDraft(),
  exportOperationEstimateItems: () => exportOperationEstimateItems(),
  exportOperationWorkItems: () => exportOperationWorkItems(),
  // VHST-7: nút "📥 Xuất Excel" khối "Tổng Quan Toàn Bộ Công Việc" (tab Báo Cáo).
  exportOperationStoreReportOverview: () => exportOperationStoreReportOverview(),
  closeOperationWorkItemModal: () => closeOperationWorkItemModal(),
  openOperationWorkItemModal: el => openOperationWorkItemModal(el.dataset.kind, Number(el.dataset.id), el.dataset.mode),
  openOperationWorkItemFormModal: el => openOperationWorkItemFormModal(el.dataset.parentId ? Number(el.dataset.parentId) : null),
  confirmOperationUseAction: el => confirmOperationUseAction(el.dataset.kind, Number(el.dataset.id)),
  closeOperationWorkItemFormModal: () => closeOperationWorkItemFormModal(),
  openOperationWorkItemEditModal: el => openOperationWorkItemEditModal(Number(el.dataset.id)),
  // LỖI ĐÃ VÁ (11/2026, người dùng báo "không thao tác được nút xóa và nút giao việc trong qlda với thực
  // hiện — CẢ hai nút không mở ra cái gì"): root cause THẬT (khác hẳn suy đoán ban đầu về modal Giao Lại
  // thiếu bindOperationDelegation — lỗi ĐÓ cũng có thật, đã vá riêng ở forEach(bindOperationDelegation),
  // nhưng KHÔNG phải nguyên nhân chính khiến 2 nút này "không mở gì cả"): deleteOperationWorkItemClient()/
  // openOperationWorkItemReassignModal() CHƯA TỪNG được khai ở registry OP_CLICK_ACTIONS này (khác hẳn
  // openOperationWorkItemEditModal/openOperationWorkItemHistoryModal... ngay bên cạnh) nên rơi vào nhánh
  // fallback cspDispatchOp() chung (core.js) — hàm đó chỉ đọc tham số qua cspCollectArgs() (data-arg0/
  // argN/arg-value/arg-el/arg-event), KHÔNG hề đọc "data-id" mà 2 nút này dùng (data-id="${w.id}", đúng
  // quy ước RIÊNG của registry OP_CLICK_ACTIONS này, xem openOperationWorkItemEditModal ngay trên) — nên
  // bị gọi với 0 tham số, id=undefined, rơi ngay vào "if (!w) return;" đầu mỗi hàm -> KHÔNG MỞ GÌ CẢ,
  // không có lỗi JS nào bị ném ra (im lặng tuyệt đối). Đúng loại lỗi đã tự cảnh báo nhiều lần ở chú thích
  // đầu OP_CLICK_ACTIONS ("hàm chưa khai báo... bị bỏ qua lặng lẽ") — khai báo tường minh, đọc "id" ĐÚNG
  // qua el.dataset.id (mirror các entry khác), là đủ sửa dứt điểm.
  deleteOperationWorkItemClient: el => deleteOperationWorkItemClient(Number(el.dataset.id)),
  openOperationWorkItemReassignModal: el => openOperationWorkItemReassignModal(Number(el.dataset.id)),
  // LỖI ĐÃ VÁ (11/2026, người dùng báo nút "💰 Giá trị đầu tư/hợp đồng" "không thao tác được bất kỳ cái
  // gì"): ĐÚNG lớp lỗi y hệt deleteOperationWorkItemClient/openOperationWorkItemReassignModal ngay trên —
  // openOperationWorkItemContractModal() cũng dùng data-id nhưng CHƯA TỪNG được khai ở registry này, rơi
  // vào fallback chỉ đọc data-arg0/argN -> id=undefined -> "if (!w) return;" thoát ngay, không mở gì cả.
  openOperationWorkItemContractModal: el => openOperationWorkItemContractModal(Number(el.dataset.id)),
  // "Nhiều Nhà Thầu" (11/2026) — dòng nhà thầu ĐỘNG trong modal "💰", mirror ĐÚNG lý do khai báo tường
  // minh ở ngay trên (data-idx/data-fidx, không phải data-arg0/argN nên fallback cspDispatchOp() không
  // tự hiểu được — phải khai ở đây mới gọi đúng hàm kèm đúng tham số).
  addOwiContractorRow: () => addOwiContractorRow(),
  removeOwiContractorRow: el => removeOwiContractorRow(Number(el.dataset.idx)),
  removeOwiContractorAttachment: el => removeOwiContractorAttachment(Number(el.dataset.idx), Number(el.dataset.fidx)),
  updateOperationWorkItemProgressAction: el => updateOperationWorkItemProgressAction(Number(el.dataset.id), el.dataset.status),
  // Correction 3 — modal "🔄 Cập Nhật Tiến Độ" (mirror #taskProgressModal), xem operationWorkItemProgressModal.
  openOperationWorkItemProgressModal: el => openOperationWorkItemProgressModal(Number(el.dataset.id)),
  closeOperationWorkItemProgressModal: () => closeOperationWorkItemProgressModal(),
  confirmOperationWorkItemProgress: () => confirmOperationWorkItemProgress(),
  openOperationAcceptanceActionModal: el => openOperationAcceptanceActionModal(Number(el.dataset.id), el.dataset.action),
  closeOperationAcceptanceActionModal: () => closeOperationAcceptanceActionModal(),
  confirmOperationAcceptanceAction: () => confirmOperationAcceptanceAction(),
  // Bug thật phát hiện lúc audit Nghiệm Thu — xem chú thích đầy đủ ở buildOperationWorkItemRow().
  openOperationWorkItemHistoryModal: el => openOperationWorkItemHistoryModal(Number(el.dataset.id)),
  closeOperationWorkItemHistoryModal: () => closeOperationWorkItemHistoryModal(),
  // VHST-5: "🔗 Liên kết" công việc — xem openOperationWorkItemDependencyModal()/submitOperationWorkItemDependencies().
  openOperationWorkItemDependencyModal: el => openOperationWorkItemDependencyModal(Number(el.dataset.id)),
  closeOperationWorkItemDependencyModal: () => closeOperationWorkItemDependencyModal(),
  submitOperationWorkItemDependencies: () => submitOperationWorkItemDependencies(),
  closeOperationOrderReceiptActionModal: () => closeOperationOrderReceiptActionModal(),
  confirmOperationOrderReceiptAction: () => confirmOperationOrderReceiptAction(),
  setOperationOrderSubTab: el => setOperationOrderSubTab(el.dataset.tab),
  // "🧾 Duyệt Nhập/Hủy Đơn Hàng" — trước đây openOperationOrderReceiptActionModal() chỉ được gọi NỘI BỘ
  // (từ case 'receive-goods'/'cancel-receipt' trong runOperationOrderAction(), qua dropdown "Khác" của
  // danh sách STORE/HO — đã gỡ) nên chưa từng cần khai ở registry này; giờ sub-tab mới gọi trực tiếp qua
  // data-op nên PHẢI khai tường minh (đăng ký riêng của module này, không tự soi window[fnName]).
  openOperationOrderReceiptActionModal: el => openOperationOrderReceiptActionModal(Number(el.dataset.id), el.dataset.action),
  // Mục E: owiAssignedToPicker (renderPeopleMultiSelect(), khuôn groupMembersPicker) sống trong
  // operationWorkItemFormModal — bọc bởi bindOperationDelegation() (OP_CLICK_ACTIONS riêng của Vận
  // Hành, KHÔNG phải bindCspDelegation() dùng chung window[fnName] mà renderPeopleMultiSelect() vốn giả
  // định) nên PHẢI khai báo tường minh 2 handler pmsAdd/pmsRemove ở đây, nếu không nút chọn/bỏ chọn
  // người phụ trách trong picker sẽ IM LẶNG không hoạt động.
  pmsAdd: el => pmsAdd(el.dataset.arg0, el.dataset.arg1),
  pmsRemove: el => pmsRemove(el.dataset.arg0, el.dataset.arg1),
  // Phê Duyệt Giá Bán Buôn (10/2026, đợt chuyển form sang sống ở Vận Hành) — "Siêu Thị Đề Xuất" dùng
  // widget tìm-kiếm-gõ-chọn đa lựa chọn dùng chung gmsAdd/gmsRemove/gmsFilter (core.js, khuôn generic
  // multi-select — khác pmsAdd/pmsRemove ở trên vốn dành riêng cho renderPeopleMultiSelect()) — cùng lý
  // do phải khai tường minh ở đây, nếu không ô tìm siêu thị sẽ IM LẶNG không gợi ý/thêm được gì.
  // LỖI ĐÃ VÁ (11/2026, người dùng báo "chọn Ngành Hàng Áp Dụng xong vẫn không khớp được người duyệt"):
  // registry riêng này đọc "arg1" TRỰC TIẾP từ el.dataset, KHÔNG qua cspCoerceArg() như đường dispatch
  // chung (cspReadArgSlot(), core.js) — nên bản vá cspArgLiteral() (bọc nháy đơn quanh mã ngành hàng
  // toàn chữ số để renderMultiSelectDropdown() giữ đúng kiểu string, xem chú thích đầy đủ tại
  // cspArgLiteral()) chỉ có tác dụng ở đường dispatch chung, KHÔNG tới registry này — khiến giá trị thêm
  // vào "Ngành Hàng Áp Dụng"/"Siêu Thị Đề Xuất" của Form Vận Hành mang NGUYÊN cặp dấu nháy đơn literal
  // (VD "'1001'" thay vì "1001"), không bao giờ khớp lại được với mã sạch đã lưu ở cấu hình người duyệt
  // (DB.nganhHangCatalog[].code/DB.itPriceWholesaleStoreMixedApprovalRules[].nganhHang, luôn là string
  // sạch). Đọc qua cspCoerceArg() y hệt đường dispatch chung để bỏ cặp nháy bọc ngoài (nếu có)/ép lại
  // đúng Number (nếu value vốn là id số không bọc nháy) — mirror đúng cspReadArgSlot().
  gmsAdd: el => gmsAdd(el.dataset.arg0, cspCoerceArg(el.dataset.arg1)),
  gmsRemove: el => gmsRemove(el.dataset.arg0, cspCoerceArg(el.dataset.arg1)),
  // Đợt E (UX rollout — nút "↺ Làm Mới"/chip "✕ Xoá file" cho 3 form Tạo Mới của module này) — cùng lý
  // do pmsAdd/pmsRemove ở trên: 2 hạ tầng dùng chung ở core.js (confirmAndResetForm()/clearSingleFileInput(),
  // vốn giả định bindCspDelegation() dùng chung window[fnName]) PHẢI khai báo tường minh ở đây, nếu
  // không nút "Làm Mới" lẫn nút "✕" trong chip file sẽ IM LẶNG không hoạt động trong module Vận Hành.
  confirmAndResetForm: el => confirmAndResetForm(el.dataset.arg0, el.dataset.arg1),
  clearSingleFileInput: el => clearSingleFileInput(el.dataset.arg0, el.dataset.arg1),
  // Nút "🔄 Nhập Lại Từ Đầu" (mở khoá field đọc từ PDF đơn hàng) — bị bỏ sót lúc thêm ở v13.5 (99896d5),
  // cùng lý do các entry phía trên: registry riêng của module này không tự tìm hàm theo window[fnName]
  // như bindCspDelegation() chung, khai báo tường minh ở đây thì nút mới thực sự phản hồi click.
  resetOperationOrderPoLock: () => resetOperationOrderPoLock(),
  // BUG THẬT phát hiện qua phản hồi người dùng ("ấn lọc Dashboard không đổi màu hoặc không di chuyển
  // như ở ô Tổng Số"): 3 thẻ dashboard (renderOperationList(), gọi buildDashboardCardsHTML() — hạ tầng
  // DÙNG CHUNG ở core.js, tự gắn data-op="filterOperationXxxByCard" data-arg0="<status>") CHƯA TỪNG được
  // khai báo ở registry riêng OP_CLICK_ACTIONS của module này — cùng lớp lỗi với handleActionCellDispatch/
  // pmsAdd/pmsRemove/confirmAndResetForm/resetOperationOrderPoLock đã ghi chú phía trên. Bấm thẻ "Tổng
  // Số" (mặc định statusFilter='' nên LUÔN hiện active sẵn ngay từ lúc tải trang, không cần click) trông
  // như vẫn hoạt động, nhưng bấm bất kỳ thẻ nào khác (Đang Chờ Duyệt/Chờ Nhập Hàng/...) hoàn toàn im
  // lặng không lọc/không đổi màu — đúng triệu chứng người dùng mô tả. Đọc "arg0" TRỰC TIẾP từ
  // el.dataset (không qua cspReadArgSlot()) vì registry này không dùng cspCollectArgs() chung.
  // Nút "🔍 Xem Quy Trình" của form đơn hàng — cùng lý do mọi entry phía trên: registry riêng của Vận
  // Hành không tự soi window[fnName] như bindCspDelegation() chung, không khai ở đây là nút im lặng.
  previewOperationOrderWorkflow: () => previewOperationOrderWorkflow(),
  filterOperationOrderByCard: el => filterOperationOrderByCard(el.dataset.arg0),
  filterOperationStoreOpenByCard: el => filterOperationStoreOpenByCard(el.dataset.arg0),
  filterOperationRepairByCard: el => filterOperationRepairByCard(el.dataset.arg0),
  // "👁️ Xem Nhanh" (9/2026) — 4 số liệu Tổng CV/Đã Nghiệm Thu/Đang Thực Hiện/Chưa Bắt Đầu ở bảng Báo Cáo.
  openOperationWorkItemQuickViewModal: el => openOperationWorkItemQuickViewModal(el.dataset.kind, Number(el.dataset.id), el.dataset.filter),
  closeOperationWorkItemQuickViewModal: () => closeOperationWorkItemQuickViewModal(),
  // Chống trùng lặp Excel import (đợt 10/2026) — nút "Gộp"/"Tạo" ở bảng xem trước Danh Mục Đầu Tư/Danh
  // Sách Công Việc, cùng khuôn confirmOperationEstimateImport()/confirmOperationWorkItemImport() ở trên.
  confirmOperationEstimateImport: () => confirmOperationEstimateImport(),
  confirmOperationWorkItemImport: () => confirmOperationWorkItemImport(),
  // Tệp đính kèm "danh mục lớn" (Danh Mục Đầu Tư) — xem 3 hàm ngay dưới viewOperationAttachment().
  viewOperationEstimateAttachment: (el, e) => { e.preventDefault(); viewOperationEstimateAttachment(Number(el.dataset.idx), Number(el.dataset.attIdx)); },
  removeOperationEstimateAttachment: el => removeOperationEstimateAttachment(Number(el.dataset.idx), Number(el.dataset.attIdx)),
  // "💲 Phê Duyệt Giá Bán Buôn" (10/2026, form chuyển từ Hỗ Trợ IT sang đây) — registry riêng của Vận
  // Hành không tự soi window[fnName]/data-op-seq như bindCspDelegation() chung, PHẢI khai tường minh mọi
  // data-op mà form (module-itsupport-price.js) dùng, nếu không toàn bộ nút trong form sẽ IM LẶNG không
  // hoạt động — đúng lớp lỗi mọi chú thích phía trên đã ghi.
  previewItPriceWorkflow: () => previewItPriceWorkflow(),
  removeOneFileFromMultiInput: el => removeOneFileFromMultiInput(el.dataset.arg0, el.dataset.arg1, el.dataset.arg2),
  // Thu gọn form (10/2026, yêu cầu người dùng "thu gọn form nhập") — registry riêng của Vận Hành KHÔNG
  // tự soi window[fnName] như bindCspDelegation() chung (xem chú thích đầu OP_CLICK_ACTIONS), nên các nút
  // "+ ..."/"✕ Thu Gọn" MỚI của 4 form (#operationOrderForm/#operationStoreOpenForm/#operationRepairForm/
  // #itPriceCreateForm) PHẢI khai tường minh ở đây, nếu không sẽ IM LẶNG không mở/đóng được gì (đúng lớp
  // lỗi mọi chú thích phía trên đã ghi — đã tự bắt được qua test-collapse-operation-forms.js).
  openOperationOrderForm: () => openOperationOrderForm(),
  closeOperationOrderForm: () => closeOperationOrderForm(),
  openOperationStoreOpenForm: () => openOperationStoreOpenForm(),
  closeOperationStoreOpenForm: () => closeOperationStoreOpenForm(),
  openOperationRepairForm: () => openOperationRepairForm(),
  closeOperationRepairForm: () => closeOperationRepairForm(),
  openItPriceCreateForm: () => openItPriceCreateForm(),
  closeItPriceCreateForm: () => closeItPriceCreateForm()
};
const OP_CHANGE_ACTIONS = {
  onOperationOrderFilterChange: () => onOperationOrderFilterChange(),
  onOperationOrderReceiptFilterChange: () => onOperationOrderReceiptFilterChange(),
  onOperationStoreOpenFilterChange: () => onOperationStoreOpenFilterChange(),
  onOperationRepairFilterChange: () => onOperationRepairFilterChange(),
  onOperationOrderReportFilterChange: () => onOperationOrderReportFilterChange(),
  renderOperationStoreReport: () => renderOperationStoreReport(),
  resolveOwiAcceptorInput: el => resolveOwiAcceptorInput(el.value),
  resolveVsoPersonInChargeInput: el => resolveVsoPersonInChargeInput(el.value),
  resolveVrPersonInChargeInput: el => resolveVrPersonInChargeInput(el.value),
  resolveEditVsoPersonInChargeInput: el => resolveEditVsoPersonInChargeInput(el.value),
  onOwiAcceptanceModeChange: () => onOwiAcceptanceModeChange(),
  syncOwiDateBounds: () => syncOwiDateBounds(),
  onOperationEstimateImportFileChange: (el, e) => onOperationEstimateImportFileChange(e),
  onOperationWorkItemImportFileChange: (el, e) => onOperationWorkItemImportFileChange(e),
  // Tick/bỏ tick 1 dòng xem trước trước khi gộp/tạo (đợt 10/2026, chống trùng lặp) — cùng khuôn
  // toggleOperationEstimateImportRow()/toggleOperationWorkItemImportRow() ở trên.
  toggleOperationEstimateImportRow: el => toggleOperationEstimateImportRow(el.dataset.idx),
  toggleOperationWorkItemImportRow: el => toggleOperationWorkItemImportRow(el.dataset.idx),
  handleOperationOrderPdfUpload: (el, e) => handleOperationOrderPdfUpload(e),
  // handleActionCellDispatch() (core.js) — dropdown "Khác ▾" dùng chung cho MỌI bảng danh sách nghiệp vụ
  // (buildActionCell()), đọc data-arg-el="0"/data-arg1/data-arg2 để gọi lại đúng hàm điều phối của module
  // (runOperationOrderAction()...). BỊ THIẾU ở đây từ trước (đợt CSP hardening riêng cho Vận Hành, xem
  // chú thích OP_CLICK_ACTIONS phía trên) khiến "🗑️ Xóa" (đã có sẵn cho operationOrders) — và giờ thêm
  // "📥 Nhập Hàng"/"🚫 Hủy Nhập" mới — hoàn toàn im lặng không chạy khi chọn trong dropdown: sự kiện
  // 'change' nổi bọt tới #vanHanhSection (root của bindOperationDelegation()) nhưng OP_CHANGE_ACTIONS
  // không có khoá "handleActionCellDispatch" nên bị bỏ qua lặng lẽ, không báo lỗi gì. Vá TẠI ĐÂY (không
  // sửa buildActionCell()/handleActionCellDispatch() dùng chung ~15+ module khác) — mirror đúng cách
  // cspDispatchOp() (core.js) tự đọc data-arg-el/data-arg1/data-arg2 để dựng lại đúng thứ tự tham số.
  // cspCoerceArg() (core.js) — ép id về Number (giống hệt cspReadArgSlot() ở đường dispatch chung),
  // KHÔNG được để nguyên chuỗi: mọi hàm điều phối phía dưới đều so sánh id bằng "===" với x.id (number).
  handleActionCellDispatch: el => handleActionCellDispatch(el, el.dataset.arg1, cspCoerceArg(el.dataset.arg2)),
  // Đợt E — cùng lý do confirmAndResetForm/clearSingleFileInput ở OP_CLICK_ACTIONS trên: onSingleFileChosen()
  // (core.js) gắn qua data-op-change="onSingleFileChosen" data-arg-el="0" data-arg1="<chip>" ở HTML
  // (vsoFile/vrFile) — nhưng cơ chế đó chỉ hiểu bởi cspDispatchOp() (bindCspDelegation() dùng chung),
  // KHÔNG phải OP_CHANGE_ACTIONS riêng của module này, nên phải khai tường minh: đọc "arg1" TRỰC TIẾP từ
  // el.dataset (không qua cspReadArgSlot()) vì el chính là input file cần truyền (data-arg-el="0").
  onSingleFileChosen: el => onSingleFileChosen(el, el.dataset.arg1),
  // Cột "Cha" ở MỖI dòng bảng Danh Mục Đầu Tư (đợt sửa lỗi lần 2 — xem chú thích đầy đủ ở
  // changeOperationEstimateItemParent()) — cho phép gán/đổi cha CHO DÒNG ĐÃ CÓ SẴN, không bắt buộc phải
  // chọn cha TRƯỚC lúc thêm dòng mới như cơ chế cũ (selEstimateNewItemParent) vẫn còn giữ song song.
  changeOperationEstimateItemParent: el => changeOperationEstimateItemParent(Number(el.dataset.idx), el.value),
  // Input file "+ Thêm tệp" của cột Tệp Đính Kèm (danh mục lớn) — el CHÍNH LÀ input file đã đổi (mirror
  // onSingleFileChosen ngay trên, không cần data-arg-el).
  onOperationEstimateAttachmentFileChange: el => onOperationEstimateAttachmentFileChange(el, Number(el.dataset.idx)),
  // "💲 Phê Duyệt Giá Bán Buôn" — cùng lý do OP_CLICK_ACTIONS ở trên.
  onItPriceFileChange: (el, e) => onItPriceFileChange(e),
  onItPriceMasterListChange: () => onItPriceMasterListChange(),
  onItPriceExpiryModeChange: () => onItPriceExpiryModeChange(),
  onMultiFileChosen: el => onMultiFileChosen(el, el.dataset.arg1),
  // "Nhiều Nhà Thầu" (11/2026) — input file RIÊNG của mỗi dòng nhà thầu trong modal "💰" (el chính là
  // input file, data-idx="N" đọc trực tiếp từ el.dataset — mirror onOperationEstimateAttachmentFileChange() ở trên).
  onOwiContractorFileChange: el => onOwiContractorFileChange(el, Number(el.dataset.idx))
};
const OP_INPUT_ACTIONS = {
  onOperationOrderFilterChange: () => onOperationOrderFilterChange(),
  onOperationStoreOpenFilterChange: () => onOperationStoreOpenFilterChange(),
  onOperationRepairFilterChange: () => onOperationRepairFilterChange(),
  renderOperationStoreReport: () => renderOperationStoreReport(),
  updateOperationOrderItemField: el => updateOperationOrderItemField(Number(el.dataset.idx), el.dataset.field, el.value),
  updateOperationEstimateItemField: el => updateOperationEstimateItemField(Number(el.dataset.idx), el.dataset.field, el.value),
  // Mục E — cùng lý do pmsAdd/pmsRemove ở OP_CLICK_ACTIONS: ô tìm người trong owiAssignedToPicker dùng
  // data-op-input="pmsFilter" (khuôn renderPeopleMultiSelect() có sẵn), phải khai báo tường minh ở đây.
  pmsFilter: el => pmsFilter(el.dataset.arg0, el.value),
  // Phê Duyệt Giá Bán Buôn — cùng lý do gmsAdd/gmsRemove ở OP_CLICK_ACTIONS: ô tìm siêu thị đề xuất dùng
  // data-op-input="gmsFilter" (khuôn generic multi-select ở core.js), phải khai báo tường minh ở đây.
  gmsFilter: el => gmsFilter(el.dataset.arg0, el.value),
  // "Nhiều Nhà Thầu" (11/2026) — tên/giá trị hợp đồng của mỗi dòng nhà thầu trong modal "💰" (mirror
  // updateOperationEstimateItemField ngay trên, cùng lý do khai báo tường minh).
  onOwiContractorNameInput: el => onOwiContractorNameInput(el),
  onOwiContractorValueInput: el => onOwiContractorValueInput(el)
};
const OP_SUBMIT_ACTIONS = {
  submitOperationOrder: e => submitOperationOrder(e),
  submitOperationStoreOpening: e => submitOperationStoreOpening(e),
  submitOperationRepair: e => submitOperationRepair(e),
  submitOperationWorkItemForm: e => submitOperationWorkItemForm(e),
  // "💲 Phê Duyệt Giá Bán Buôn" — cùng lý do OP_CLICK_ACTIONS ở trên.
  submitItPriceApproval: e => submitItPriceApproval(e)
};
// LỖ HỔNG ĐÃ VÁ (đợt rà soát diện rộng 10/2026, phát hiện qua agent audit cơ chế khoá nút chống
// double-submit): bindOperationDelegation() tự dựng registry riêng (OP_CLICK_ACTIONS/OP_CHANGE_ACTIONS/
// OP_INPUT_ACTIONS/OP_SUBMIT_ACTIONS) thay vì window[fnName] như bindCspDelegation() chung (core.js) —
// trước đây gọi THẲNG fn(el, e)/fn(e), hoàn toàn KHÔNG qua runCspOp() nên #vanHanhSection + 10 modal
// con của nó (bind ở forEach(bindOperationDelegation) ngay dưới) chưa từng được hưởng khoá nút chống bấm
// nhiều lần vừa thêm toàn hệ thống — bấm liên tiếp "Gửi phê duyệt" Đặt Hàng/Mở Siêu Thị/Sửa Chữa... vẫn
// gửi được nhiều lần trước khi request đầu xong. runCspOp() (core.js, định nghĩa trước module này luôn
// qua <script src="/js/core.js"> tĩnh ở index.html — module-vanhanh.js chỉ tải LƯỜI sau đó qua
// MODULE_LOAD_GROUPS nên chắc chắn đã có sẵn) nhận (el, fn, args) tổng quát, không phụ thuộc cách fn
// được tra cứu — gọi lại y hệt nó thay vì tự fn(...) là đủ, giữ nguyên đúng args cũ (el,e)/(e) từng
// hàm đang nhận, không đổi chữ ký bất kỳ hàm OP_*_ACTIONS nào.
// LỖI THẬT phát hiện lúc rà soát chuyên sâu trước go-live (11/2026, qua test-collapse-operation-forms.js
// — bấm "➕ Thêm Hạng Mục" 1 LẦN nhưng thêm 2 dòng): #vanHanhSection từng được gán CẢ bindCspDelegation()
// (core.js, dispatch chung qua window[fnName]) LẪN bindOperationDelegation() này (registry riêng
// OP_CLICK_ACTIONS/OP_CHANGE_ACTIONS/OP_INPUT_ACTIONS/OP_SUBMIT_ACTIONS) — 2 listener 'click' ĐỘC LẬP
// trên CÙNG 1 gốc DOM, cả 2 đều khớp `[data-op="addOperationOrderItemRow"]` và đều gọi được hàm (vì hàm
// top-level trong file này cũng chính là window['addOperationOrderItemRow']) -> chạy 2 LẦN mỗi cú bấm.
// Khoá opInFlight không chặn được vì addOperationOrderItemRow() là hàm ĐỒNG BỘ (không trả Promise) nên
// runCspOp() không có gì để gắn cờ trước khi listener thứ 2 (đăng ký sau, bindOperationDelegation) kiểm
// tra. Đúng loại lỗi đã tự cảnh báo ở chú thích ngay phía trên OP_CLICK_ACTIONS ("gắn lại nhiều lần -> 1
// cú bấm chạy hành động nhiều lần") — chỉ là xảy ra giữa 2 HỆ THỐNG delegation khác nhau, không phải gắn
// lại cùng 1 hệ thống. Fix: KHÔNG còn gọi bindCspDelegation('vanHanhSection') nữa (xem core.js, đã xoá
// dòng đó) — thay vào đó, mỗi nhánh dưới đây tự FALLBACK sang đúng cspDispatchOp() chung (core.js) khi
// registry riêng của module này không có entry, giữ nguyên tác dụng "bắt mọi nút data-op mới thêm mà
// quên đăng ký vào OP_*_ACTIONS" (lý do bindCspDelegation('vanHanhSection') từng được thêm — xem lịch sử
// comment cũ) nhưng không double-dispatch, và nhân tiện cũng bảo vệ luôn 10 modal con
// (operationEstimateModal/operationWorkItemModal/...) trước đây CHƯA từng có lớp dự phòng này.
function bindOperationDelegation(rootId) {
  const root = document.getElementById(rootId);
  if (!root) return;
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-op]');
    if (!el || !root.contains(el)) return;
    if (el.dataset.opInFlight === '1') return;
    const fn = OP_CLICK_ACTIONS[el.dataset.op];
    if (fn) { runCspOp(el, fn, [el, e]); return; }
    cspDispatchOp(el, e, 'data-op');
  });
  root.addEventListener('change', (e) => {
    const el = e.target.closest('[data-op-change]');
    if (!el || !root.contains(el)) return;
    if (el.dataset.opInFlight === '1') return;
    const fn = OP_CHANGE_ACTIONS[el.dataset.opChange];
    if (fn) { runCspOp(el, fn, [el, e]); return; }
    cspDispatchOp(el, e, 'data-op-change');
  });
  root.addEventListener('input', (e) => {
    const el = e.target.closest('[data-op-input]');
    if (!el || !root.contains(el)) return;
    if (el.dataset.opInFlight === '1') return;
    const fn = OP_INPUT_ACTIONS[el.dataset.opInput];
    if (fn) { runCspOp(el, fn, [el, e]); return; }
    cspDispatchOp(el, e, 'data-op-input');
  });
  root.addEventListener('submit', (e) => {
    const el = e.target.closest('[data-op-submit]');
    if (!el || !root.contains(el)) return;
    const fn = OP_SUBMIT_ACTIONS[el.dataset.opSubmit];
    if (fn) {
      if (el.dataset.opInFlight === '1') return;
      runCspOp(el, fn, [e]);
      return;
    }
    // Nhanh hiem (registry rieng khong co entry): mo phong dung khuon nhanh data-op-submit cua
    // bindCspDelegation() (core.js) — preventDefault() VÔ ĐIỀU KIỆN trước (xem chú thích tại đó: form
    // AJAX không bao giờ được submit gốc, kể cả lượt bấm thứ 2 lúc đang khoá opInFlight).
    e.preventDefault();
    if (el.dataset.opInFlight === '1') return;
    const fnName = el.getAttribute('data-op-submit');
    const fn2 = window[fnName];
    if (typeof fn2 === 'function') { runCspOp(el, fn2, [e]); return; }
    ensureFnReady(fnName).then(() => {
      const fn3 = window[fnName];
      if (typeof fn3 === 'function') runCspOp(el, fn3, [e]);
    }).catch(err => reportCspDispatchFailure('CSP dispatch (submit): không tải được mô-đun cho hàm', fnName, err));
  });
}
// BUG THẬT phát hiện lúc kiểm tra lại VHST-5 sau phản hồi người dùng ("🔗 Liên kết" không dùng được):
// 'operationWorkItemDependencyModal' (modal "🔗 Liên Kết Công Việc Phụ Thuộc" — public/index.html) CHƯA
// TỪNG được đăng ký ở forEach(bindOperationDelegation) này từ lúc VHST-5 được thêm — modal này là 1 <div>
// ĐỘC LẬP cấp cao (không lồng trong operationWorkItemModal), nên click "💾 Lưu Liên Kết"/"Huỷ"/"✕" bên
// trong nó KHÔNG bubble tới bất kỳ root đã bind nào — hoàn toàn không phản hồi (nút mở modal
// "openOperationWorkItemDependencyModal" vẫn chạy được vì nằm TRONG operationWorkItemModal đã bind, nên
// modal vẫn mở ra bình thường — chỉ các thao tác BÊN TRONG modal mới bị "chết"). Cùng lớp lỗi với
// hrLifecycleSection (CSP-delegation) đã phát hiện ở Đợt E — xem chú thích ở đó. Thêm modal này vào danh
// sách là fix DUY NHẤT cần thiết, không cần đổi gì ở HTML/logic khác.
//
// LỖI ĐÃ VÁ (11/2026, người dùng báo "không thao tác được nút xóa và nút giao việc trong qlda với thực
// hiện"): đây là fix THỨ 2, BỔ SUNG cho nguyên nhân CHÍNH đã vá ở OP_CLICK_ACTIONS (xem chú thích đầy đủ
// tại entry "deleteOperationWorkItemClient"/"openOperationWorkItemReassignModal" phía trên — nguyên nhân
// chính khiến CẢ 2 nút "không mở gì cả" là thiếu khai báo registry, KHÔNG phải lỗi modal này). Nhưng
// 'operationWorkItemReassignModal' (public/index.html, nút "🔁 Giao Lại" thêm 11/2026) RIÊNG nó còn có
// thêm 1 lỗi lớp thứ 2: nó CŨNG là 1 <div> ĐỘC LẬP cấp cao như operationWorkItemDependencyModal ở trên,
// bị bỏ sót khỏi mảng này — nên NGAY CẢ SAU KHI vá registry (modal mở ra đúng), nút "💾 Giao Lại"/"Huỷ"
// BÊN TRONG modal vẫn sẽ "chết" nếu thiếu dòng dưới đây, đúng y hệt triệu chứng + nguyên nhân đã có ở
// VHST-5 (xem test-operation-vhst-uibugfix.js, kịch bản "Giao Lại" thêm cùng đợt vá này). Nút "🗑️ Xoá"
// (deleteOperationWorkItemClient) KHÔNG cần thêm gì ở danh sách này — nó dùng showConfirmModal()/
// #genericConfirmModal (bindCspDelegation() riêng ở core.js, độc lập hoàn toàn với danh sách này).
// LỖI ĐÃ VÁ (11/2026, người dùng báo "ấn nút lưu và hủy ko khả dụng ở phần sửa chữa"): 'editOperationRepairModal'
// (modal "✏️ Sửa Đề Xuất Sửa Chữa", A3) CŨNG là 1 <div> độc lập cấp cao như operationWorkItemDependencyModal/
// operationWorkItemReassignModal ở trên, bị bỏ sót khỏi mảng này — nút mở modal (openEditOperationRepairModal,
// nằm TRONG operationProcessModal đã bind) vẫn chạy bình thường, nhưng "💾 Lưu Thay Đổi"/"✕ Hủy Bỏ"/chọn
// tệp đính kèm BÊN TRONG modal này hoàn toàn không phản hồi khi bấm thật.
// LỖI ĐÃ VÁ (11/2026, người dùng báo nút "💰 Giá trị đầu tư/hợp đồng" "không thao tác được bất kỳ cái
// gì"): 'operationWorkItemContractModal' (C2, Giá Trị Đầu Tư tự động theo Danh Mục Đầu Tư + Giá Trị Hợp
// Đồng + tệp đính kèm nhiều file) CŨNG là 1 <div> độc lập cấp cao, bị bỏ sót khỏi mảng này — cùng lớp lỗi
// editOperationRepairModal/operationWorkItemReassignModal ở trên.
// 'kiemKeSection' (12/2026) — thêm vào đây khi Kiểm Kê promote thành module TOP-LEVEL riêng, tách khỏi
// #vanHanhSection: nút "setKiemKeSubTab" (8 sub-tab) đọc data-tab qua wrapper riêng trong
// OP_CLICK_ACTIONS ngay trên (el => setKiemKeSubTab(el.dataset.tab)) — generic cspDispatchOp() không tự
// đọc data-tab, PHẢI qua đúng bindOperationDelegation() này (KHÔNG gọi thêm bindCspDelegation() song
// song cho root này, xem chú thích tại core.js — sẽ double-dispatch mọi nút khác).
['vanHanhSection', 'kiemKeSection', 'operationEstimateModal', 'operationWorkItemModal', 'operationWorkItemFormModal', 'operationAcceptanceActionModal', 'operationProcessModal', 'operationWorkItemProgressModal', 'operationOrderReceiptModal', 'operationWorkItemHistoryModal', 'operationWorkItemDependencyModal', 'operationWorkItemQuickViewModal', 'operationWorkItemReassignModal', 'editOperationRepairModal', 'operationWorkItemContractModal', 'editOperationStoreOpeningModal'].forEach(bindOperationDelegation);

