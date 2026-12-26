// ==========================================
// 4. MODULE HỢP ĐỒNG & GIẤY PHÉP (CONTRACT MODULE)
// ==========================================
// Khi khác null: form đang ở chế độ SỬA hồ sơ hợp đồng có id này (thay vì tạo mới).
let editingContractId = null;

// Đổi sub-tab "Phê Duyệt" (tạo mới hồ sơ GỐC hoặc phụ lục — CẢ HAI đều qua hàng chờ duyệt PENDING trừ
// khi người tạo có quyền tự duyệt, đều khai được Đợt Thanh Toán) / "Quản Lý Hợp Đồng & Giấy Phép" (chỉ
// hồ sơ ĐÃ APPROVED — nhập tay hồ sơ hợp đồng/phụ lục ĐÃ CÓ chữ ký thật ký ngoài hệ thống, tự động
// APPROVED ngay lập tức, không có Đợt Thanh Toán, không qua hàng chờ). contractOpMode đổi hẳn danh sách
// option theo tab đang đứng — không dùng chung 1 bộ option như trước, vì "Bổ Sung Phụ Lục" giờ tách
// làm 2 nghĩa khác nhau tuỳ tab (chờ duyệt thật ở Phê Duyệt, hay nhập tay đã ký ở Quản Lý HĐ).
function setContractSubTab(subTab) {
  window.scrollTo({ top: 0, behavior: 'auto' }); // Tránh "bay xuống cuối" khi đổi tab con — xem setSystemSubTab().
  resetListPage('contract');
  // Mục 0 (10/2026, đợt "không bỏ qua bất kỳ subtab nào"): checkbox độc lập contractApproval/contractManage
  // — tắt riêng tab nào thì tự chuyển sang tab còn lại.
  const canApproval = hasModuleAccess(currentUser, 'contractApproval');
  const canManageTab = hasModuleAccess(currentUser, 'contractManage');
  const contractTabOrder = [['APPROVAL', canApproval], ['MANAGE', canManageTab]];
  const curContractTab = contractTabOrder.find(([k]) => k === subTab);
  if (!curContractTab || !curContractTab[1]) {
    // LỖI ĐÃ VÁ (rà soát v24.74→v24.90, 10/2026, mức Cao — cùng lớp "stuck-fallback" đã vá ở 13 hàm
    // setXSubTab() khác, VD setItSupportSubTab() 11/2026): trước đây khi CẢ 2 checkbox
    // contractApproval/contractManage đều bị tắt, code cũ vẫn GIỮ NGUYÊN subTab đang xin mở
    // (`: 'APPROVAL'`/`: 'MANAGE'`) — khai thác được vì canAccessContractModule() KHÔNG chặn cả module
    // (chỉ cần user.dept, gần như ai cũng có, hoặc là người duyệt/thành viên quy trình), nên module vẫn
    // mở và hiện đủ form/danh sách của sub-tab đã bị khoá. Đổi về `null` khi không còn sibling nào được
    // phép — xem `if (!subTab) { ...; return; }` bên dưới, tự dừng không vẽ nội dung gì.
    const fallback = contractTabOrder.find(([, ok]) => ok);
    subTab = fallback ? fallback[0] : null;
  }
  activeContractSubTab = subTab;
  const activeCls = 'px-3 py-1 rounded text-xs font-bold bg-cyan-700 text-white';
  const inactiveCls = 'px-3 py-1 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnContractSubApproval').className = (subTab === 'APPROVAL' ? activeCls : inactiveCls) + (canApproval ? '' : ' hidden');
  document.getElementById('btnContractSubManage').className = (subTab === 'MANAGE' ? activeCls : inactiveCls) + (canManageTab ? '' : ' hidden');

  // Không còn sub-tab nào được phép xem (cả 2 checkbox contractApproval/contractManage đều bị tắt) — ẩn
  // hẳn nút mở form + danh sách rồi dừng luôn, KHÔNG gọi onContractOpModeChange()/renderContracts(): 2
  // hàm đó giả định activeContractSubTab luôn là 'APPROVAL'/'MANAGE' và không có nhánh lọc riêng cho
  // `null` — gọi tiếp sẽ lọc THIẾU (renderContracts() rơi vào nhánh `else` kiểu Quản Lý HĐ nhưng bỏ qua
  // điều kiện `approvalStatus !== 'APPROVED'`, lộ cả hồ sơ PENDING/DRAFT) thay vì không hiện gì. Xoá luôn
  // nội dung bảng/dashboard cũ trong DOM (không chỉ ẩn) vì hàm này còn được gọi lại khi dữ liệu quyền làm
  // mới (xem core.js, chỗ gọi setContractSubTab(activeContractSubTab) sau khi refresh quyền).
  if (!subTab) {
    document.getElementById('btnContractManageNew').classList.add('hidden');
    document.getElementById('contractManageFormWrap').classList.add('hidden');
    document.getElementById('contractPaymentColHeader').classList.add('hidden');
    document.getElementById('contractDashboardCards').innerHTML = '';
    const tbody = document.getElementById('contractTableBody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">Bạn không có quyền xem mục này.</td></tr>';
    return;
  }

  // "Nhập Hợp Đồng/Phụ Lục Đã Ký" (chỉ có ở sub-tab Quản Lý HĐ) tạo hồ sơ ĐÃ DUYỆT ngay, bỏ qua toàn bộ
  // quy trình Phê Duyệt — từ nay cần quyền RIÊNG `contractImportSigned` (trước đây dùng chung
  // contractCreate: ai tạo được hợp đồng thường cũng tự nhập được hợp đồng "đã ký" không cần ai duyệt).
  // Điểm gác THẬT ở server (contracts.extraValidate, lib/createValidation.js). Pattern "thu gọn form
  // nhập" (10/2026): form #contractManageFormWrap giờ LUÔN bắt đầu ẩn (class="hidden" tĩnh ở HTML), chỉ
  // mở khi bấm "+ Thêm Hợp Đồng/Phụ Lục" (openContractManageForm()) hoặc "✏️ Sửa" 1 hồ sơ có sẵn
  // (openEditContract()) — ở ĐÂY chỉ còn quyết định NÚT "+ Thêm..." có hiện hay không theo ĐÚNG điều
  // kiện cũ (ẩn nút khi đang ở Quản Lý HĐ mà không có quyền contractImportSigned), và LUÔN ép form về
  // trạng thái ẩn mỗi lần đổi sub-tab (closeContractManageForm(), cũng tự thoát chế độ Sửa dở nếu có) để
  // không lộ form đã mở từ sub-tab/quyền trước sang sub-tab hiện tại.
  const canImportSigned = !!(currentUser.perms?.admin || currentUser.perms?.contractImportSigned);
  document.getElementById('btnContractManageNew').classList.toggle('hidden', subTab === 'MANAGE' && !canImportSigned);
  closeContractManageForm();
  document.getElementById('contractPaymentColHeader').classList.toggle('hidden', subTab !== 'MANAGE');
  document.getElementById('contractListTitle').innerText = subTab === 'APPROVAL' ? '📋 Danh Sách Hợp Đồng Chờ Duyệt' : '📋 Danh Sách Hợp Đồng & Giấy Phép';
  document.getElementById('contractManageFormTitle').innerText = subTab === 'APPROVAL' ? '➕ Tạo Mới / Bổ Sung Phụ Lục Hợp Đồng' : '📥 Nhập Hợp Đồng / Phụ Lục Đã Ký';
  document.getElementById('contractManageFormHint').innerText = subTab === 'APPROVAL'
    ? 'Hồ sơ mới (hợp đồng gốc hoặc phụ lục) sẽ chờ phê duyệt (trừ khi bạn có quyền tự duyệt) rồi mới chuyển sang "Quản Lý Hợp Đồng & Giấy Phép" để theo dõi.'
    : 'Dùng khi đã có bản hợp đồng/phụ lục ký sẵn ngoài hệ thống cần nhập lưu — tự động ở trạng thái đã duyệt ngay, không qua hàng chờ Phê Duyệt.';

  const opModeSelect = document.getElementById('contractOpMode');
  opModeSelect.innerHTML = subTab === 'APPROVAL'
    ? '<option value="NEW">➕ Tạo Mới Hợp Đồng</option><option value="ADDENDUM">📎 Bổ Sung Phụ Lục (chờ duyệt)</option>'
    : '<option value="IMPORT_CONTRACT">📥 Nhập Hợp Đồng Đã Ký</option><option value="IMPORT_ADDENDUM">📎 Nhập Phụ Lục Đã Ký</option>';

  cancelEditContract();
  opModeSelect.value = subTab === 'APPROVAL' ? 'NEW' : 'IMPORT_CONTRACT';
  onContractOpModeChange();
  renderContracts();
}

// Pattern "thu gọn form nhập" (10/2026) — cùng khuôn openMhVendorForm()/closeMhVendorForm()
// (module-muahang.js): form #contractManageFormWrap chỉ mở khi bấm "+ Thêm Hợp Đồng/Phụ Lục", luôn ẩn
// lại ngay sau khi lưu/đổi sub-tab (closeContractManageForm()) hoặc bấm "✕ Thu Gọn".
function openContractManageForm() {
  document.getElementById('contractManageFormWrap').classList.remove('hidden');
}
function closeContractManageForm() {
  document.getElementById('contractManageFormWrap').classList.add('hidden');
  cancelEditContract();
}

// 4 chế độ: NEW (Tạo Mới, tab Phê Duyệt) / ADDENDUM (Bổ Sung Phụ Lục CHỜ DUYỆT, tab Phê Duyệt) /
// IMPORT_CONTRACT (Nhập Hợp Đồng Đã Ký, tab Quản Lý HĐ) / IMPORT_ADDENDUM (Nhập Phụ Lục Đã Ký, tab
// Quản Lý HĐ). isAddendumMode = có phải phụ lục không (khoá Phòng ban/Loại Pháp Lý/Đối tác theo hợp
// đồng gốc, mã tự sinh <mã gốc>-PLHD<số>) — đúng cho cả ADDENDUM và IMPORT_ADDENDUM. isImportMode = có
// phải nhập hồ sơ đã ký sẵn không (ẩn Đợt Thanh Toán, đổi nhãn tệp đính kèm thành "... Đã Ký") — đúng
// cho cả IMPORT_CONTRACT và IMPORT_ADDENDUM. Cùng mô hình onDocOpModeChange().
function onContractOpModeChange() {
  const mode = document.getElementById('contractOpMode').value;
  const isAddendumMode = (mode === 'ADDENDUM' || mode === 'IMPORT_ADDENDUM');
  const isImportMode = (mode === 'IMPORT_CONTRACT' || mode === 'IMPORT_ADDENDUM');
  // Trường bổ sung đổi đúng bộ theo sub-tab đang ở (Phê Duyệt dùng CONTRACT_APPROVAL, Quản Lý HĐ dùng
  // CONTRACT_MANAGE) — xem FORM_TABS. submitContractReq() đọc lại đúng bộ này khi thu thập dữ liệu.
  renderDynamicInputsForModule(isImportMode ? 'CONTRACT_MANAGE' : 'CONTRACT_APPROVAL', 'dynamicFieldsContainer_CONTRACT');
  document.getElementById('contractAddendumTargetWrap').classList.toggle('hidden', !isAddendumMode);
  // Nhãn phân biệt rõ 2 luồng dùng chung ô này: tab Phê Duyệt (ADDENDUM) trình phụ lục MỚI chờ duyệt,
  // tab Quản Lý HĐ (IMPORT_ADDENDUM) nhập thẳng phụ lục ĐÃ KÝ sẵn (không qua hàng chờ duyệt).
  document.getElementById('contractAddendumTargetLabel').innerText = mode === 'IMPORT_ADDENDUM'
    ? 'Chọn Hợp Đồng Để Bổ Sung Phụ Lục đã ký'
    : 'Chọn Hợp Đồng Để Bổ Sung Phụ Lục';
  // Đợt Thanh Toán: hiện cho NEW/ADDENDUM (cả 2 đều qua Phê Duyệt, phụ lục CÓ thể phát sinh thanh toán
  // riêng — độc lập với hợp đồng gốc, xem uploadContractSignedFile()/startContractPayment() ở
  // lib/recordActions.js), ẩn cho 2 chế độ IMPORT (nhập hồ sơ đã ký sẵn, không cần khai lại đợt thanh
  // toán ở đây).
  document.getElementById('contractInstallmentsWrap').classList.toggle('hidden', isImportMode);
  // Cấp Phê Duyệt Cuối Cùng/lớp bổ sung: chỉ áp dụng cho hồ sơ đi qua quy trình Phê Duyệt HĐ (NEW/
  // ADDENDUM) — 2 chế độ IMPORT bỏ qua hàng chờ nên ẩn hẳn, không cần chọn.
  document.getElementById('contractApprovalLevelWrap').classList.toggle('hidden', isImportMode);
  document.getElementById('contractApprovalDropdownWrap').classList.toggle('hidden', isImportMode);
  // 2 nút "Xem Quy Trình" tráo nhau theo chế độ: tab Phê Duyệt xem quy trình duyệt hồ sơ hợp đồng, tab
  // Quản Lý HĐ (IMPORT_*) xem quy trình duyệt Tài liệu ký — 2 map cấu hình hoàn toàn khác nhau.
  document.getElementById('contractPreviewWfBtn')?.classList.toggle('hidden', isImportMode);
  document.getElementById('contractManagePreviewWfBtn')?.classList.toggle('hidden', !isImportMode);
  if (isImportMode) {
    document.getElementById('contractApprovalLayersSection').classList.add('hidden');
    document.getElementById('contractApprovalLayersContainer').innerHTML = '';
    document.getElementById('contractApprovalDropdownPanel').innerHTML = '';
    updateContractApprovalDropdownLabel();
  } else {
    renderContractApprovalLayerCheckboxes();
  }
  document.getElementById('contractTitleLabel').innerText = isAddendumMode ? 'Tên Phụ Lục' : 'Tên Hợp Đồng / Tên Giấy Phép';
  let fileLabel = 'Tệp Đính Kèm Hợp Đồng / Giấy Phép';
  if (mode === 'ADDENDUM') fileLabel = 'Tệp Đính Kèm Phụ Lục';
  else if (mode === 'IMPORT_CONTRACT') fileLabel = 'Hợp Đồng Đã Ký (bản scan)';
  else if (mode === 'IMPORT_ADDENDUM') fileLabel = 'Phụ Lục Hợp Đồng Đã Ký (bản scan)';
  document.getElementById('contractFileLabel').innerText = fileLabel;
  // Nhãn nút Gửi (10/2026, cùng đợt vá hiểu nhầm ở previewContractManageWorkflow()): 2 chế độ IMPORT_*
  // KHÔNG đi qua bước duyệt nào (luôn APPROVED ngay) nên tuyệt đối không ghi "Gửi phê duyệt" — dễ khiến
  // người dùng tưởng còn chờ ai đó duyệt. Chỉ áp dụng khi KHÔNG ở chế độ Sửa (openEditContract() tự ghi
  // đè '💾 Cập Nhật Hợp Đồng' SAU khi gọi hàm này, luôn ép mode='NEW' nên không xung đột ở đây).
  document.getElementById('contractSubmitBtn').innerText = isImportMode ? '💾 Lưu Hồ Sơ Đã Ký (Không Qua Duyệt)' : 'Gửi phê duyệt';
  document.getElementById('contractCustodianDept').disabled = isAddendumMode;
  document.getElementById('contractType').disabled = isAddendumMode;
  document.getElementById('contractPartner').readOnly = isAddendumMode;

  if (isAddendumMode) {
    document.getElementById('contractDept').disabled = true;
    populateContractAddendumTargets();
    document.getElementById('contractAddendumTarget').value = '';
    document.getElementById('contractAddendumTargetInput').value = '';
    document.getElementById('contractCode').value = '';
    document.getElementById('contractTitle').value = '';
    document.getElementById('contractDept').value = '';
    document.getElementById('contractCustodianDept').value = '';
    document.getElementById('contractType').value = '';
    document.getElementById('contractPartner').value = '';
    renderContractInstallmentsList([]);
  } else {
    document.getElementById('contractTitle').value = '';
    document.getElementById('contractPartner').value = '';
    renderContractInstallmentsList([]);
    // Chế độ "Tạo Mới"/"Nhập Hợp Đồng Đã Ký" — tự chọn sẵn + khoá lại đúng phòng ban của người dùng
    // (nếu chỉ có 1 lựa chọn thật sự), thay vì luôn mở khoá vô điều kiện như trước — xem
    // applyOwnDeptAutoSelect() ở core.js.
    applyOwnDeptAutoSelect(document.getElementById('contractDept'), getScopedDepts(currentUser, {}));
    refreshContractCodePreview();
  }
}

// Mã Hợp Đồng tự sinh sống theo Phòng ban/Loại Pháp Lý đang chọn — áp dụng cho cả "Tạo Mới" (NEW) lẫn
// "Nhập Hợp Đồng Đã Ký" (IMPORT_CONTRACT), vì cả 2 đều tạo 1 hồ sơ hợp đồng GỐC mới (khác ADDENDUM/
// IMPORT_ADDENDUM — mã phụ lục tự sinh riêng theo hợp đồng gốc, xem onContractAddendumTargetChange()).
function refreshContractCodePreview() {
  if (!['NEW', 'IMPORT_CONTRACT'].includes(document.getElementById('contractOpMode').value)) return;
  const dept = document.getElementById('contractDept').value;
  const type = document.getElementById('contractType').value;
  document.getElementById('contractCode').value = (dept && type) ? generateContractCode(dept, type) : '';
}

// Danh sách hợp đồng được phép "Bổ Sung Phụ Lục" — chỉ hợp đồng GỐC đã APPROVED, người dùng có quyền
// tạo hồ sơ hợp đồng CHO ĐÚNG PHÒNG BAN ĐÓ. Làm gọn phân quyền Hợp Đồng (10/2026, "6-module"):
// contractCreate giờ là quyền PHẲNG boolean (forceOwnDept) — phụ lục luôn tạo với dept = phòng ban
// CHÍNH MÌNH (khớp createValidation.js chặn payload.dept !== root.dept), nên điều kiện tương đương là
// "đang giữ contractCreate VÀ hợp đồng gốc CÙNG phòng ban với mình" thay vì scopeAllows(...scope cũ).
// Dựng <datalist> (native, thay cho bảng button tự dựng trước đây — xem ghi chú ở
// contractAddendumTargetWrap) — mỗi option format "<mã> — <tên>", khớp lại bởi
// resolveContractAddendumTargetInput().
function populateContractAddendumTargets() {
  const hidden = document.getElementById('contractAddendumTarget');
  const visible = document.getElementById('contractAddendumTargetInput');
  const datalist = document.getElementById('contractAddendumTargetDatalist');
  if (!hidden || !visible || !datalist) return;
  const prevVal = hidden.value;
  // Sắp theo Mã Hợp Đồng cho dễ dò tìm — trước đây để nguyên thứ tự DB.contracts (thứ tự tạo), danh
  // sách dài dần theo thời gian sẽ càng khó lướt tìm đúng hợp đồng cần bổ sung phụ lục.
  const eligible = DB.contracts.filter(c =>
    !c.isAddendum && c.approvalStatus === 'APPROVED' &&
    (currentUser.perms?.admin || (currentUser.perms?.contractCreate && c.dept === currentUser.dept))
  ).sort((a, b) => String(a.code).localeCompare(String(b.code)));

  sddSetOptions('contractAddendumTargetDatalist', eligible.map(c => `${c.code} — ${c.title}`));

  const stillEligible = eligible.find(c => String(c.id) === prevVal);
  if (stillEligible) {
    hidden.value = prevVal;
    visible.value = `${stillEligible.code} — ${stillEligible.title}`;
  } else {
    hidden.value = '';
    visible.value = '';
  }
}

// Gõ trong ô "Chọn Hợp Đồng Để Bổ Sung Phụ Lục" -> tách phần mã ở đầu chuỗi đã gõ (trước " — ", khớp
// đúng format option ở populateContractAddendumTargets()), tìm đúng 1 hợp đồng gốc theo mã -> ghi id vào
// input ẩn contractAddendumTarget (giữ nguyên .value cho onContractAddendumTargetChange()/
// submitContractReq() đọc, không đổi gì ở 2 nơi đó), rồi chạy tiếp đúng logic khoá Mã/Phòng ban/Loại/Đối
// tác như trước. Gõ tự do/chưa khớp đúng option nào -> để trống input ẩn, y hệt trạng thái "chưa chọn".
function resolveContractAddendumTargetInput(rawValue) {
  const codePart = String(rawValue || '').split(' — ')[0].trim();
  const match = codePart ? DB.contracts.find(c => !c.isAddendum && String(c.code) === codePart) : null;
  document.getElementById('contractAddendumTarget').value = match ? String(match.id) : '';
  onContractAddendumTargetChange();
}

// Chọn xong hợp đồng cần bổ sung phụ lục -> khoá Mã/Phòng ban/Loại/Đối tác theo đúng hợp đồng gốc,
// đề xuất sẵn mã phụ lục tiếp theo.
function onContractAddendumTargetChange() {
  const rootId = Number(document.getElementById('contractAddendumTarget').value);
  const root = DB.contracts.find(c => c.id === rootId);
  if (!root) {
    document.getElementById('contractCode').value = '';
    document.getElementById('contractDept').value = '';
    document.getElementById('contractCustodianDept').value = '';
    document.getElementById('contractType').value = '';
    document.getElementById('contractPartner').value = '';
    return;
  }
  document.getElementById('contractCode').value = generateAddendumCode(root);
  document.getElementById('contractDept').value = root.dept;
  // Phụ lục PHẢI cùng đơn vị custodian với hợp đồng gốc (server ép buộc, xem
  // createValidation.js contracts.extraValidate) — khoá sẵn đúng giá trị của gốc, không để trống dù
  // gốc đang dùng mặc định (custodianDept === dept), tránh gửi rỗng rồi server tự resolve lại theo
  // dept MỚI nếu sau này dept phụ lục có thể khác gốc.
  document.getElementById('contractCustodianDept').value = root.custodianDept || root.dept;
  document.getElementById('contractType').value = root.type;
  document.getElementById('contractPartner').value = root.partner;
}

// Các Đợt Thanh Toán — mảng {description, amount, dueDate} nhập ở form Tạo Mới, đi kèm hồ sơ chờ
// duyệt (chỉ hợp đồng GỐC mới có, phụ lục không có — xem onContractOpModeChange()). Ô "%" chỉ là tiện
// ích NHẬP LIỆU ở client (không lưu vào hồ sơ, server vẫn chỉ nhận description/amount/dueDate như cũ)
// — gõ % tự tính ra Số tiền theo ĐÚNG Giá Trị Hợp Đồng (#contractAmount) tại thời điểm gõ, và ngược
// lại gõ thẳng Số tiền cũng tự suy ra % tương ứng để 2 ô luôn khớp nhau.
function getContractAmountValue() {
  return getMoneyValue(document.getElementById('contractAmount'));
}

function renderContractInstallmentsList(installments) {
  const container = document.getElementById('contractInstallmentsList');
  if (!container) return;
  const totalAmount = getContractAmountValue();
  container.innerHTML = (installments || []).map((it, idx) => {
    const amt = it.amount || 0;
    // Suy % hiển thị lại từ amount/tổng khi mở form Sửa (percent không được lưu vào hồ sơ) — chỉ để
    // tiện xem lại, không có gì khớp thì để trống, không ép người dùng phải gõ lại.
    const percentDisplay = (totalAmount > 0 && amt > 0) ? (Math.round((amt / totalAmount) * 10000) / 100) : '';
    return `
    <div class="flex gap-2 items-center" data-installment-row="${idx}">
      <input placeholder="Mô tả đợt (VD: Đợt 1 - tạm ứng 30%)" value="${escapeHtml(it.description || '')}" class="flex-1 border p-1.5 rounded contract-installment-desc">
      <div class="flex items-center gap-0.5">
        <input type="text" inputmode="decimal" placeholder="%" value="${percentDisplay}" data-op-input="onContractInstallmentPercentInput" data-arg-el="0" title="Nhập % để tự tính Số tiền theo Giá Trị Hợp Đồng" class="w-16 border p-1.5 rounded text-right contract-installment-percent">
        <span class="text-gray-500 text-xs">%</span>
      </div>
      <input type="text" inputmode="numeric" placeholder="Số tiền (VNĐ)" value="${formatMoneyDisplay(amt)}" data-op-input="onContractInstallmentAmountInput" data-arg-el="0" class="w-40 border p-1.5 rounded contract-installment-amount money-input">
      <input type="date" value="${escapeHtml(it.dueDate || '')}" class="w-40 border p-1.5 rounded contract-installment-due">
      <button type="button" data-op="removeContractInstallmentRow" data-arg0="${idx}" class="text-red-500 font-bold hover:underline px-1">✕</button>
    </div>
  `;
  }).join('') || '<p class="text-gray-400 italic text-[11px]">Chưa có đợt thanh toán nào — bấm "+ Thêm Đợt" nếu cần.</p>';
}

// Gõ % -> tự tính Số tiền = % × Giá Trị Hợp Đồng. Tính lại TOÀN BỘ các đợt có % (không chỉ riêng đợt
// vừa gõ) theo phương pháp "làm tròn luỹ kế" (xem recalcContractInstallmentAmountsFromPercent) — nếu
// làm tròn riêng lẻ từng đợt (VD 3 đợt cùng 33.33%), tổng 3 đợt có thể lệch vài đồng so với Giá Trị
// Hợp Đồng do sai số làm tròn cộng dồn, khiến server từ chối lưu dù người dùng chỉ dùng đúng công cụ %.
function onContractInstallmentPercentInput(inputEl) {
  const totalAmount = getContractAmountValue();
  if (totalAmount <= 0) return;
  recalcContractInstallmentAmountsFromPercent();
}

// Gõ thẳng Số tiền -> suy ngược lại % tương ứng để ô % luôn khớp, không bắt buộc (nếu chưa có Giá Trị
// Hợp Đồng thì bỏ qua, giữ ô % như cũ).
function onContractInstallmentAmountInput(inputEl) {
  const row = inputEl.closest('[data-installment-row]');
  if (!row) return;
  const totalAmount = getContractAmountValue();
  const percentInput = row.querySelector('.contract-installment-percent');
  if (!percentInput || totalAmount <= 0) return;
  const amount = getMoneyValue(inputEl);
  percentInput.value = amount > 0 ? (Math.round((amount / totalAmount) * 10000) / 100) : '';
}

// Khi Giá Trị Hợp Đồng đổi (đang gõ dở #contractAmount) hoặc khi 1 ô % đổi, các đợt ĐÃ nhập % phải
// tính lại Số tiền theo đúng tổng mới — "% dựa trên tổng tiền hợp đồng" chỉ có ý nghĩa khi luôn bám
// theo tổng hiện tại. Đợt nào chưa từng gõ % (ô % trống) thì giữ nguyên số tiền đã nhập tay, không tự
// ý đổi.
//
// Làm tròn theo % LUỸ KẾ (cumulative), không làm tròn riêng từng đợt: mỗi đợt = làm tròn(tổng ×
// %cộng-dồn-đến-đợt-này) - làm tròn(tổng × %cộng-dồn-đến-đợt-trước) — đảm bảo tổng các đợt có % LUÔN
// khớp chính xác làm tròn(tổng × tổng-%-đã-nhập) mà không lệch dần qua nhiều đợt như làm tròn từng đợt
// riêng lẻ. Nếu tổng % nhập đúng 100% thì tổng các đợt khớp CHÍNH XÁC Giá Trị Hợp Đồng.
function recalcContractInstallmentAmountsFromPercent() {
  const totalAmount = getContractAmountValue();
  let cumulativePercent = 0;
  let prevCumulativeAmount = 0;
  document.querySelectorAll('#contractInstallmentsList [data-installment-row]').forEach(row => {
    const percentInput = row.querySelector('.contract-installment-percent');
    const amountInput = row.querySelector('.contract-installment-amount');
    if (!percentInput || !amountInput) return;
    const percent = parseFloat(percentInput.value.replace(',', '.')) || 0;
    if (percent > 0) {
      cumulativePercent += percent;
      const cumulativeAmount = Math.round(totalAmount * cumulativePercent / 100);
      amountInput.value = formatMoneyDisplay(cumulativeAmount - prevCumulativeAmount);
      prevCumulativeAmount = cumulativeAmount;
    }
  });
}

function addContractInstallmentRow() {
  const current = collectContractInstallments();
  current.push({ description: '', amount: '', dueDate: '' });
  renderContractInstallmentsList(current);
}

function removeContractInstallmentRow(idx) {
  const current = collectContractInstallments();
  current.splice(idx, 1);
  renderContractInstallmentsList(current);
}

function collectContractInstallments() {
  return [...document.querySelectorAll('#contractInstallmentsList [data-installment-row]')].map(row => ({
    description: row.querySelector('.contract-installment-desc').value.trim(),
    amount: getMoneyValue(row.querySelector('.contract-installment-amount')),
    dueDate: row.querySelector('.contract-installment-due').value
  }));
}

// ===== "Đổi Hình Thức Thanh Toán" sau khi hợp đồng đã APPROVED (yêu cầu mới) — modal RIÊNG
// (#contractPaymentTypeChangeModal), KHÔNG dùng chung #contractInstallmentsList (đang thuộc form Sửa,
// 2 khối không thể trùng id) — mirror nhẹ CÙNG cơ chế %<->Số tiền ở trên nhưng đọc/ghi ID riêng "cptc*".
// Giá Trị Hợp Đồng KHÔNG đổi ở luồng này (không có ô nhập amount) — luôn lấy thẳng contract.amount hiện
// tại của hồ sơ đang mở (cptcContractId).
let cptcContractId = null;

function renderCptcInstallmentsList(installments, totalAmount) {
  const container = document.getElementById('cptcInstallmentsList');
  if (!container) return;
  container.innerHTML = (installments || []).map((it, idx) => {
    const amt = it.amount || 0;
    const percentDisplay = (totalAmount > 0 && amt > 0) ? (Math.round((amt / totalAmount) * 10000) / 100) : '';
    return `
    <div class="flex gap-2 items-center" data-cptc-row="${idx}">
      <input placeholder="Mô tả đợt (VD: Đợt 1 - tạm ứng 30%)" value="${escapeHtml(it.description || '')}" class="flex-1 border p-1.5 rounded cptc-desc">
      <div class="flex items-center gap-0.5">
        <input type="text" inputmode="decimal" placeholder="%" value="${percentDisplay}" data-op-input="onCptcInstallmentPercentInput" data-arg-el="0" title="Nhập % để tự tính Số tiền theo Giá Trị Hợp Đồng" class="w-16 border p-1.5 rounded text-right cptc-percent">
        <span class="text-gray-500 text-xs">%</span>
      </div>
      <input type="text" inputmode="numeric" placeholder="Số tiền (VNĐ)" value="${formatMoneyDisplay(amt)}" data-op-input="onCptcInstallmentAmountInput" data-arg-el="0" class="w-40 border p-1.5 rounded cptc-amount money-input">
      <input type="date" value="${escapeHtml(it.dueDate || '')}" class="w-40 border p-1.5 rounded cptc-due">
      <button type="button" data-op="removeCptcInstallmentRow" data-arg0="${idx}" class="text-red-500 font-bold hover:underline px-1">✕</button>
    </div>
  `;
  }).join('') || '<p class="text-gray-400 italic text-[11px]">Chưa có đợt thanh toán nào — bấm "+ Thêm Đợt" nếu cần.</p>';
}

function cptcTotalAmount() {
  return DB.contracts.find(x => x.id === cptcContractId)?.amount || 0;
}

function onCptcInstallmentPercentInput() {
  if (cptcTotalAmount() <= 0) return;
  recalcCptcInstallmentAmountsFromPercent();
}

function onCptcInstallmentAmountInput(inputEl) {
  const row = inputEl.closest('[data-cptc-row]');
  if (!row) return;
  const totalAmount = cptcTotalAmount();
  const percentInput = row.querySelector('.cptc-percent');
  if (!percentInput || totalAmount <= 0) return;
  const amount = getMoneyValue(inputEl);
  percentInput.value = amount > 0 ? (Math.round((amount / totalAmount) * 10000) / 100) : '';
}

// Cùng thuật toán làm tròn luỹ kế như recalcContractInstallmentAmountsFromPercent() ở trên.
function recalcCptcInstallmentAmountsFromPercent() {
  const totalAmount = cptcTotalAmount();
  let cumulativePercent = 0;
  let prevCumulativeAmount = 0;
  document.querySelectorAll('#cptcInstallmentsList [data-cptc-row]').forEach(row => {
    const percentInput = row.querySelector('.cptc-percent');
    const amountInput = row.querySelector('.cptc-amount');
    if (!percentInput || !amountInput) return;
    const percent = parseFloat(percentInput.value.replace(',', '.')) || 0;
    if (percent > 0) {
      cumulativePercent += percent;
      const cumulativeAmount = Math.round(totalAmount * cumulativePercent / 100);
      amountInput.value = formatMoneyDisplay(cumulativeAmount - prevCumulativeAmount);
      prevCumulativeAmount = cumulativeAmount;
    }
  });
}

function addCptcInstallmentRow() {
  const current = collectCptcInstallments();
  current.push({ description: '', amount: '', dueDate: '' });
  renderCptcInstallmentsList(current, cptcTotalAmount());
}

function removeCptcInstallmentRow(idx) {
  const current = collectCptcInstallments();
  current.splice(idx, 1);
  renderCptcInstallmentsList(current, cptcTotalAmount());
}

function collectCptcInstallments() {
  return [...document.querySelectorAll('#cptcInstallmentsList [data-cptc-row]')].map(row => ({
    description: row.querySelector('.cptc-desc').value.trim(),
    amount: getMoneyValue(row.querySelector('.cptc-amount')),
    dueDate: row.querySelector('.cptc-due').value
  }));
}

function openContractPaymentTypeChangeModal(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c) return;
  if (c.creator !== currentUser.username) return alert('Chỉ người tạo hợp đồng mới yêu cầu đổi hình thức thanh toán được!');
  if (c.approvalStatus !== 'APPROVED') return alert('Hợp đồng chưa được phê duyệt xong, vui lòng dùng nút "✏️ Sửa" thay vì đổi hình thức thanh toán.');
  if (c.pendingPaymentTypeChange) return alert('Hợp đồng đang có 1 yêu cầu đổi hình thức thanh toán khác chờ duyệt.');
  if (hasAnyPaymentRequestForSourceClient('CONTRACT', c.id)) return alert('Hợp đồng đã có đề nghị thanh toán, không thể đổi hình thức thanh toán nữa.');
  cptcContractId = id;
  document.getElementById('cptcPaymentType').value = c.paymentType === 'PERIODIC' ? 'PERIODIC' : 'ONE_TIME';
  document.getElementById('cptcReason').value = '';
  renderCptcInstallmentsList(c.paymentInstallments || [], c.amount || 0);
  document.getElementById('contractPaymentTypeChangeModal').classList.remove('hidden');
}

function closeContractPaymentTypeChangeModal() {
  document.getElementById('contractPaymentTypeChangeModal').classList.add('hidden');
  cptcContractId = null;
}

async function submitContractPaymentTypeChange(e) {
  e.preventDefault();
  const c = DB.contracts.find(x => x.id === cptcContractId);
  if (!c) return;
  const payload = {
    newPaymentType: document.getElementById('cptcPaymentType').value === 'PERIODIC' ? 'PERIODIC' : 'ONE_TIME',
    newPaymentInstallments: collectCptcInstallments(),
    reason: document.getElementById('cptcReason').value.trim()
  };
  let updated;
  try {
    const res = await fetch(`/api/records/contracts/${c.id}/request-payment-type-change`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    if (res.status === 401) { handleSessionExpired(); return; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
    updated = body.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.contracts.findIndex(x => x.id === updated.id);
  if (idx !== -1) DB.contracts[idx] = updated;
  logSystemAction('CONTRACT', 'REQUEST_PAYMENT_TYPE_CHANGE', `Yêu cầu đổi hình thức thanh toán hợp đồng [${updated.code}]`, 'SUCCESS', updated.code);
  alert('✅ Đã gửi yêu cầu đổi hình thức thanh toán, đang chờ duyệt!');
  closeContractPaymentTypeChangeModal();
  renderContracts();
}

// Chỉ đúng người có tên trong contractManageDeptWorkflows[dept] (hoặc admin) — mirror chính xác
// isApproverForContractManageWorkflow() ở lib/recordActions.js, TÁI SỬ DỤNG resolveContractManageWorkflow()
// đã có sẵn ở core.js (cùng dữ liệu DB.contractManageDeptWorkflows dùng cho Duyệt/Từ chối Tài liệu ký).
function isApproverForContractManageWorkflowClient(user, contract) {
  if (user?.perms?.admin) return true;
  const { approvers } = resolveContractManageWorkflow(contract);
  return Object.values(approvers || {}).some(list => (Array.isArray(list) ? list : [list]).includes(user.username));
}

async function callContractPaymentTypeChangeAction(id, action, payload) {
  const res = await fetch(`/api/records/contracts/${id}/${action}-payment-type-change`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {})
  });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
  return body;
}

function approveContractPaymentTypeChangeAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c || !c.pendingPaymentTypeChange) return;
  const newLabel = c.pendingPaymentTypeChange.newPaymentType === 'PERIODIC' ? 'Thanh toán định kỳ' : 'Thanh toán 1 lần';
  showConfirmModal({
    title: 'Duyệt đổi hình thức thanh toán',
    bodyHTML: `Duyệt yêu cầu đổi hình thức thanh toán của hợp đồng "<b>${escapeHtml(c.title)}</b>" (${escapeHtml(c.code)}) sang "<b>${newLabel}</b>"?`,
    confirmLabel: 'Duyệt',
    onConfirm: async () => {
      if (!(await approvalAuthReady())) return;
      let result;
      try { result = await callContractPaymentTypeChangeAction(id, 'approve', {}); }
      catch (err) { return alert(`⛔ ${err.message}`); }
      const updated = result.item;
      const idx = DB.contracts.findIndex(x => x.id === id);
      if (idx !== -1) DB.contracts[idx] = updated;
      logSystemAction('CONTRACT', 'APPROVE_PAYMENT_TYPE_CHANGE', `Duyệt đổi hình thức thanh toán hợp đồng [${updated.code}]`, 'SUCCESS', updated.code);
      alert('✅ Đã duyệt đổi hình thức thanh toán!');
      renderContracts();
    }
  });
}

function rejectContractPaymentTypeChangeAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c || !c.pendingPaymentTypeChange) return;
  const reason = prompt('Nhập lý do từ chối yêu cầu đổi hình thức thanh toán:');
  if (reason === null) return;
  if (!reason.trim()) return alert('⛔ Vui lòng nhập lý do từ chối!');
  showConfirmModal({
    title: 'Từ chối đổi hình thức thanh toán',
    bodyHTML: `Từ chối yêu cầu đổi hình thức thanh toán của hợp đồng "<b>${escapeHtml(c.title)}</b>"?<br><span class="text-xs text-gray-500">Lý do: ${escapeHtml(reason.trim())}</span>`,
    confirmLabel: 'Từ Chối',
    onConfirm: async () => {
      let result;
      try { result = await callContractPaymentTypeChangeAction(id, 'reject', { reason: reason.trim() }); }
      catch (err) { return alert(`⛔ ${err.message}`); }
      const updated = result.item;
      const idx = DB.contracts.findIndex(x => x.id === id);
      if (idx !== -1) DB.contracts[idx] = updated;
      logSystemAction('CONTRACT', 'REJECT_PAYMENT_TYPE_CHANGE', `Từ chối đổi hình thức thanh toán hợp đồng [${updated.code}] - Lý do: ${reason.trim()}`, 'WARNING', updated.code);
      alert('❌ Đã từ chối yêu cầu đổi hình thức thanh toán!');
      renderContracts();
    }
  });
}

async function submitContractReq(e) {
  e.preventDefault();
  if (editingContractId !== null) return updateContractReq(e);

  const mode = document.getElementById('contractOpMode').value;
  const isAddendum = (mode === 'ADDENDUM' || mode === 'IMPORT_ADDENDUM');
  const isSignedImport = (mode === 'IMPORT_CONTRACT' || mode === 'IMPORT_ADDENDUM');
  const code = document.getElementById('contractCode').value.trim();
  const dept = document.getElementById('contractDept').value;
  const custodianDept = document.getElementById('contractCustodianDept').value;
  const type = document.getElementById('contractType').value;
  const title = document.getElementById('contractTitle').value.trim();
  const partner = document.getElementById('contractPartner').value.trim();
  const amount = getMoneyValue(document.getElementById('contractAmount'));
  const startDate = document.getElementById('contractStartDate').value;
  const endDate = document.getElementById('contractEndDate').value;
  const content = document.getElementById('contractContent').value.trim();
  // Ngày Mong Muốn Phê Duyệt (11/2026, tuỳ chọn) — chỉ đặt được LÚC TẠO ở đây; sau khi hồ sơ đã vào
  // hàng chờ PENDING, mọi thay đổi mốc này PHẢI đi qua đúng tính năng "Gia Hạn" (core.js::
  // openApprovalExtensionModal(), routes/workflow.js) để giữ đúng log lịch sử gia hạn + reset
  // overdueNotified — CỐ Ý không đọc/gửi field này ở updateContractReq() (nhánh Sửa hồ sơ) để tránh có
  // 2 đường ghi đè khác nhau lên CÙNG 1 field.
  const desiredApprovalDate = document.getElementById('contractDesiredApprovalDate')?.value || null;
  const fileInput = document.getElementById('contractFile');

  let rootContractId = null;
  if (isAddendum) {
    rootContractId = Number(document.getElementById('contractAddendumTarget').value);
    if (!rootContractId) return alert('Vui lòng chọn hợp đồng cần bổ sung phụ lục!');
  }

  if (DB.contracts.some(c => c.code === code)) {
    return alert('Mã hợp đồng đã tồn tại!');
  }

  // Cấp Phê Duyệt Cuối Cùng/lớp bổ sung — chỉ đọc khi KHÔNG phải luồng nhập hồ sơ đã ký sẵn (server tự
  // bỏ qua các field này ở nhánh isSignedImport, xem lib/createValidation.js). Đọc + kiểm tra NGAY ở
  // đây (trước khi tải tệp lên) — trước đây chỉ đọc SAU KHI đã tải tệp xong, nên chọn thiếu người
  // duyệt chỉ bị phát hiện SAU 1 lượt tải tệp tốn công (server mới từ chối) — cùng khuôn
  // submitSubmissionReq() (module-vanbantrinh.js), kiểm tra sớm trước khi upload.
  const { selectedLayerKeys, selectedLayerMembers } = isSignedImport ? { selectedLayerKeys: [], selectedLayerMembers: {} } : readSelectedContractLayers();
  const approvalLevel = isSignedImport ? null : document.getElementById('contractApprovalLevel').value;
  if (!isSignedImport) {
    const rule = getContractApprovalLevelRule(approvalLevel);
    const contractLayers = getContractApprovalLayers();
    for (const layerKey of selectedLayerKeys) {
      const layer = contractLayers.find(l => l.key === layerKey);
      if (rule.locked.includes(layerKey)) {
        // Lớp bị khoá bắt buộc chỉ có card chọn người khi nhóm admin gán có NHIỀU HƠN 1 người (nhóm
        // chỉ 1 người thì dùng thẳng, không cần chọn — xem renderContractApprovalLayerCheckboxes()).
        const groupMembers = (DB.contractApprovalGroups || []).find(g => g.id === layerKey)?.members || [];
        if (groupMembers.length > 1 && (selectedLayerMembers[layerKey] || []).length !== 1) {
          return alert(`⛔ Vai trò bắt buộc "${layer?.label}" đang có ${groupMembers.length} người được cấu hình — vui lòng chọn ĐÚNG 1 người phê duyệt cụ thể!`);
        }
        continue;
      }
      if ((selectedLayerMembers[layerKey] || []).length === 0) {
        return alert(`⛔ Đã tick lớp "${layer?.label}" nhưng chưa chọn người nào duyệt — vui lòng chọn ít nhất 1 người!`);
      }
    }
  }

  const file = fileInput.files[0];
  if (!file) {
    const missingLabel = isSignedImport ? (isAddendum ? 'phụ lục hợp đồng đã ký' : 'hợp đồng đã ký') : (isAddendum ? 'phụ lục' : 'hợp đồng / giấy phép');
    return alert(`Vui lòng chọn tệp ${missingLabel}!`);
  }

  let uploaded, customData;
  try {
    uploaded = await uploadFileToServer(file, 'contract');
    customData = await collectDynamicFieldsData(isSignedImport ? 'CONTRACT_MANAGE' : 'CONTRACT_APPROVAL', 'dynamicFieldsContainer_CONTRACT');
  } catch (err) {
    return alert(`⛔ Tải tệp lên thất bại: ${err.message}`);
  }

  // Loại Thanh Toán ("Thanh toán 1 lần"/"Thanh toán định kỳ") — chi phối nút "🧾 Lập Thanh Toán" ở tab
  // Quản Lý HĐ có LẶP LẠI được sau khi hoàn tất hay không (xem canManageContractPaymentClient()/
  // startContractPaymentAction() bên dưới, lib/recordActions.js startContractPayment()). Không đọc/gửi
  // ở luồng "Nhập Hợp Đồng Đã Ký" (server luôn ép về mặc định 'ONE_TIME' cho luồng đó, không có ý nghĩa
  // gì với hồ sơ coi như đã thanh toán từ trước).
  const paymentType = document.getElementById('contractPaymentType')?.value === 'PERIODIC' ? 'PERIODIC' : 'ONE_TIME';

  const contractPayload = {
    code, dept, custodianDept, type, title, partner, amount, startDate, endDate, content,
    desiredApprovalDate,
    customData,
    fileName: uploaded.fileName,
    fileType: uploaded.fileType,
    fileUrl: uploaded.fileUrl,
    createdAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
    notifiedThresholds: [],
    isAddendum,
    rootContractId: isAddendum ? rootContractId : null,
    paymentInstallments: isSignedImport ? [] : collectContractInstallments(),
    paymentType,
    isSignedImport,
    approvalLevel,
    selectedApprovalLayers: selectedLayerKeys,
    selectedLayerMembers
  };

  let newContract;
  try {
    const result = await callCreateAction('contracts', contractPayload);
    newContract = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.contracts.unshift(newContract);
  if (isSignedImport) {
    logSystemAction('CONTRACT', isAddendum ? 'IMPORT_CONTRACT_ADDENDUM_SIGNED' : 'IMPORT_CONTRACT_SIGNED',
      `Nhập ${isAddendum ? `phụ lục [${newContract.code}] cho hợp đồng [${newContract.rootContractId}]` : `hợp đồng [${code} - ${title}]`} đã ký sẵn`,
      'SUCCESS', newContract.code);
    alert(`✅ Đã nhập ${isAddendum ? 'phụ lục' : 'hợp đồng'} đã ký thành công!`);
  } else if (isAddendum) {
    logSystemAction('CONTRACT', 'CREATE_CONTRACT_ADDENDUM', `Bổ sung phụ lục [${newContract.code} - ${title}] cho hợp đồng [${newContract.rootContractId}]`, 'SUCCESS', newContract.code);
    // Luôn PENDING (bỏ tự duyệt) — báo đúng người duyệt BƯỚC 1 của quy trình vừa được server tự dựng
    // (newContract.effectiveApprovers), không còn dò theo cờ quyền phẳng contractApprove cũ.
    const approvers = newContract.effectiveApprovers?.[1] || [];
    notifyUsersByEmail('CONTRACT', 'NOTIFY_APPROVAL_NEEDED', newContract.code, approvers,
      `[VPDT] Phụ lục hợp đồng chờ duyệt: ${title}`,
      buildApprovalNeededEmailBody({
        ticketType: 'Phụ Lục Hợp Đồng', ticketNumber: newContract.code, summary: title,
        creatorName: currentUser.name, creatorDept: newContract.dept, createdAt: newContract.createdAt,
        stepName: 'Bước 1'
      }));
    alert('✅ Đã gửi phụ lục, đang chờ phê duyệt!');
  } else {
    logSystemAction('CONTRACT', 'CREATE_CONTRACT', `Tạo hồ sơ hợp đồng [${code} - ${title}]`, 'SUCCESS', code);
    const approvers = newContract.effectiveApprovers?.[1] || [];
    notifyUsersByEmail('CONTRACT', 'NOTIFY_APPROVAL_NEEDED', newContract.code, approvers,
      `[VPDT] Hợp đồng chờ duyệt: ${title}`,
      buildApprovalNeededEmailBody({
        ticketType: 'Hợp Đồng', ticketNumber: newContract.code, summary: title,
        creatorName: currentUser.name, creatorDept: newContract.dept, createdAt: newContract.createdAt,
        stepName: 'Bước 1'
      }));
    alert('✅ Đã gửi hồ sơ hợp đồng, đang chờ phê duyệt!');
  }
  resetContractForm();
  // Thu gọn form lại sau khi lưu thành công (pattern "thu gọn form nhập", 10/2026) — cùng khuôn
  // closeMhVendorForm() gọi sau submitMhVendorForm() ở module-muahang.js.
  document.getElementById('contractManageFormWrap').classList.add('hidden');
  renderContracts();
}

// Xem trước quy trình duyệt TÀI LIỆU KÝ (tab "Quản Lý HĐ", DB.contractManageDeptWorkflows) — KHÁC HẲN
// previewContractApprovalWorkflow() (module-vanbantrinh.js) vốn xem quy trình duyệt hồ sơ hợp đồng ở tab
// "Phê Duyệt" (DB.contractApprovalDeptWorkflows). Nút gọi hàm này chỉ hiện ở 2 chế độ IMPORT_* — xem
// onContractOpModeChange().
//
// LỖI NGƯỜI DÙNG BÁO CÁO (10/2026, hiểu nhầm là "upload bỏ qua phê duyệt"): nút này nằm ngay trong form
// "📥 Nhập Hợp Đồng/Phụ Lục Đã Ký" nên người dùng tưởng quy trình xem được ở đây sẽ áp dụng cho hồ sơ sắp
// nhập — thực ra 2 chế độ IMPORT_* luôn tạo hồ sơ Ở TRẠNG THÁI ĐÃ DUYỆT NGAY (xem comment isSignedImport
// ở lib/createValidation.js), quy trình xem trước ở đây chỉ áp dụng cho lần "Tải Tài Liệu Ký" bổ sung SAU
// NÀY trên 1 hồ sơ ĐÃ CÓ sẵn (uploadContractSignedFile()), không liên quan gì tới hồ sơ đang nhập. Thêm
// câu cảnh báo riêng vào footer modal để không còn gây hiểu nhầm — không đổi hành vi/dữ liệu gì khác.
function previewContractManageWorkflow() {
  const dept = document.getElementById('contractDept').value;
  if (!dept) return alert('Vui lòng chọn Phòng Ban Quản Lý trước khi xem quy trình!');
  openGenericWorkflowPreviewModal(
    '🔍 Xem Trước Quy Trình Duyệt Tài Liệu Ký (Quản Lý HĐ)',
    `Phòng ban: ${dept}`,
    (DB.contractManageDeptWorkflows || {})[dept],
    `Phòng ban "${dept}" chưa được cấu hình quy trình duyệt Tài liệu ký.`,
    '⚠️ Quy trình này CHỈ áp dụng cho lần "Tải Tài Liệu Ký" bổ sung sau này trên 1 hợp đồng đã có sẵn trong hệ thống. Hồ sơ bạn đang NHẬP Ở ĐÂY (Nhập Hợp Đồng/Phụ Lục Đã Ký) sẽ được lưu ở trạng thái ĐÃ DUYỆT ngay khi bấm nút bên dưới, không qua bước duyệt nào.'
  );
}

// resetContractForm() — nút "↺ Làm Mới" (data-op="confirmAndResetForm" data-arg1="resetContractForm",
// xem core.js) VÀ luồng tạo hồ sơ thành công ở trên (trước đây "e.target.reset(); onContractOpModeChange();"
// viết thẳng tại chỗ gọi). CỐ Ý viết RIÊNG, không gọi lại/refactor cancelEditContract() dù có phần trùng
// lặp: cancelEditContract() dành cho việc THOÁT chế độ Sửa (gọi từ setContractSubTab()/openEditContract()/
// updateContractReq(), đã có test hồi quy) — đổi hành vi/tần suất gọi onContractOpModeChange() ở đó không
// cần thiết cho việc này. Hàm này xử lý được cả trường hợp bấm "Làm Mới" khi đang SỬA dở (thoát Sửa
// NGAY, không cần bấm "Huỷ Sửa" trước) bằng cách tự đưa mọi cờ liên quan chế độ Sửa về mặc định rồi gọi
// onContractOpModeChange() — hàm ĐÃ tự lo mã tự sinh (refreshContractCodePreview()), panel phê duyệt bổ
// sung, render lại trường bổ sung, VÀ trắng "Các Đợt Thanh Toán" về rỗng (renderContractInstallmentsList([])),
// đúng NGUYÊN VẸN hành vi mỗi lần đổi "Loại Thao Tác"/mở tab mới — không cần viết lại logic riêng.
function resetContractForm() {
  editingContractId = null;
  const formEl = document.getElementById('contractForm');
  if (!formEl) return;
  formEl.reset();
  document.getElementById('contractDept').disabled = false;
  document.getElementById('contractCustodianDept').disabled = false;
  document.getElementById('contractType').disabled = false;
  document.getElementById('contractPartner').readOnly = false;
  document.getElementById('contractFile').required = true;
  document.getElementById('contractFileEditHint').classList.add('hidden');
  document.getElementById('contractSubmitBtn').innerText = 'Gửi phê duyệt';
  document.getElementById('contractCancelEditBtn').classList.add('hidden');
  const opModeSelect = document.getElementById('contractOpMode');
  if (opModeSelect.options.length) opModeSelect.value = opModeSelect.options[0].value;
  onContractOpModeChange();
  clearSingleFileInput('contractFile', 'contractFileChip');
}

// Mở form hiện có ở chế độ SỬA, chỉ cho phép người đã tạo hồ sơ đó thực hiện.
function openEditContract(contractId) {
  const c = DB.contracts.find(x => x.id === contractId);
  if (!c) return;
  // LỖI ĐÃ VÁ (re-audit lần 9, mức TB — cùng đợt với guard nút "✏️ Sửa" ở bảng danh sách phía trên):
  // mirror ĐÚNG lối thoát admin của editContract() (lib/recordActions.js:65-68) — admin sửa được hồ sơ
  // NHÁP/BỊ TỪ CHỐI/CẦN BỔ SUNG dù không phải người tạo, KHÔNG mở rộng cho PENDING.
  const isAdminEscapeStatus = c.approvalStatus === 'DRAFT' || c.approvalStatus === 'REJECTED' || c.approvalStatus === 'NEEDS_SUPPLEMENT';
  if (c.creator !== currentUser.username && !(currentUser.perms?.admin && isAdminEscapeStatus)) {
    return alert('⛔ Bạn chỉ có thể sửa hồ sơ hợp đồng do chính mình tạo!');
  }
  if (c.approvalStatus === 'APPROVED') {
    return alert('⛔ Hợp đồng đã được phê duyệt xong, không thể sửa nữa!');
  }

  editingContractId = contractId;
  document.getElementById('contractManageFormWrap').classList.remove('hidden');
  document.getElementById('contractOpMode').value = 'NEW';
  onContractOpModeChange();
  // onContractOpModeChange() ở trên đã render lại (trống) đúng bộ trường bổ sung CONTRACT_APPROVAL (chế
  // độ Sửa luôn ép về NEW) — điền lại giá trị cũ ngay sau đó, cùng khuôn editInternalPostUI().
  prefillDynamicFieldsData('dynamicFieldsContainer_CONTRACT', c.customData);

  document.getElementById('contractCode').value = c.code;
  document.getElementById('contractDept').value = c.dept;
  document.getElementById('contractDept').disabled = !!c.isAddendum;
  document.getElementById('contractCustodianDept').value = c.custodianDept || '';
  document.getElementById('contractCustodianDept').disabled = !!c.isAddendum;
  document.getElementById('contractType').value = c.type;
  document.getElementById('contractType').disabled = !!c.isAddendum;
  // c.approvalLevel không được onContractOpModeChange() ở trên phục hồi (nó chỉ render lại panel theo
  // giá trị ĐANG có sẵn trong <select>, thường vẫn là lựa chọn của lượt tạo/sửa TRƯỚC đó) — phải gán
  // đúng giá trị đã lưu của hồ sơ này rồi render lại panel "Phê Duyệt" một lần nữa cho khớp.
  document.getElementById('contractApprovalLevel').value = c.approvalLevel || 'KHAC';
  renderContractApprovalLayerCheckboxes();
  document.getElementById('contractTitle').value = c.title;
  document.getElementById('contractPartner').value = c.partner;
  document.getElementById('contractAmount').value = formatMoneyDisplay(c.amount);
  const paymentTypeSel = document.getElementById('contractPaymentType');
  if (paymentTypeSel) paymentTypeSel.value = c.paymentType === 'PERIODIC' ? 'PERIODIC' : 'ONE_TIME';
  document.getElementById('contractStartDate').value = c.startDate;
  document.getElementById('contractEndDate').value = c.endDate;
  document.getElementById('contractContent').value = c.content;
  document.getElementById('contractInstallmentsWrap').classList.remove('hidden');
  renderContractInstallmentsList(c.paymentInstallments || []);

  const fileInput = document.getElementById('contractFile');
  fileInput.value = '';
  fileInput.required = false;
  document.getElementById('contractFileEditHint').classList.remove('hidden');

  document.getElementById('contractSubmitBtn').innerText = '💾 Cập Nhật Hợp Đồng';
  document.getElementById('contractCancelEditBtn').classList.remove('hidden');

  document.getElementById('contractForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function cancelEditContract() {
  editingContractId = null;
  document.getElementById('contractForm').reset();
  // contractApprovalLevel giờ là <select> thật nên form.reset() ở trên đã tự đưa về đúng option đầu
  // (KHAC) rồi — vẫn đặt lại tường minh ở đây cho chắc (cùng lý do contractOpMode ở dưới cần gán tay).
  document.getElementById('contractAddendumTarget').value = '';
  document.getElementById('contractApprovalLevel').value = 'KHAC';
  applyOwnDeptAutoSelect(document.getElementById('contractDept'), getScopedDepts(currentUser, {}));
  document.getElementById('contractCustodianDept').disabled = false;
  document.getElementById('contractType').disabled = false;
  document.getElementById('contractFile').required = true;
  document.getElementById('contractFileEditHint').classList.add('hidden');
  document.getElementById('contractSubmitBtn').innerText = 'Gửi phê duyệt';
  document.getElementById('contractCancelEditBtn').classList.add('hidden');
  // Đặt lại mode = option ĐẦU TIÊN đang có trong <select> (không hardcode 'NEW' — danh sách option đổi
  // theo tab, xem setContractSubTab(); setContractSubTab() luôn tự set lại giá trị đúng NGAY SAU khi
  // gọi hàm này nên dòng dưới chỉ là an toàn khi cancelEditContract() được gọi độc lập, vd nút "Huỷ Sửa").
  const opModeSelect = document.getElementById('contractOpMode');
  if (opModeSelect.options.length) opModeSelect.value = opModeSelect.options[0].value;
  renderContractInstallmentsList([]);
}

async function updateContractReq(e) {
  const c = DB.contracts.find(x => x.id === editingContractId);
  if (!c) { cancelEditContract(); return; }
  // LỖI ĐÃ VÁ (re-audit lần 9, mức TB — cùng đợt với openEditContract()/nút "✏️ Sửa" ở trên): đây là
  // guard THẬT trước khi POST lên server — openEditContract() chỉ mở được MODAL, nếu guard Ở ĐÂY không
  // sửa theo thì admin bấm "✏️ Sửa" xong, sửa xong, bấm Lưu vẫn bị client tự chặn trước khi gọi server.
  const isAdminEscapeStatus = c.approvalStatus === 'DRAFT' || c.approvalStatus === 'REJECTED' || c.approvalStatus === 'NEEDS_SUPPLEMENT';
  if (c.creator !== currentUser.username && !(currentUser.perms?.admin && isAdminEscapeStatus)) {
    cancelEditContract();
    return alert('⛔ Bạn chỉ có thể sửa hồ sơ hợp đồng do chính mình tạo!');
  }

  const dept = document.getElementById('contractDept').value;
  const custodianDept = document.getElementById('contractCustodianDept').value;
  const type = document.getElementById('contractType').value;
  const title = document.getElementById('contractTitle').value.trim();
  const partner = document.getElementById('contractPartner').value.trim();
  const amount = getMoneyValue(document.getElementById('contractAmount'));
  const startDate = document.getElementById('contractStartDate').value;
  const endDate = document.getElementById('contractEndDate').value;
  const content = document.getElementById('contractContent').value.trim();
  const fileInput = document.getElementById('contractFile');
  const newFile = fileInput.files[0];

  // Ghi nhận các trường thực sự thay đổi để đưa vào Nhật ký hệ thống (audit trail).
  const paymentType = document.getElementById('contractPaymentType')?.value === 'PERIODIC' ? 'PERIODIC' : 'ONE_TIME';
  const fieldLabels = {
    dept: 'Phòng Ban', custodianDept: 'Đơn Vị Tiếp Nhận Theo Dõi & Thanh Toán', type: 'Loại Pháp Lý', title: 'Tên Hợp Đồng', partner: 'Đối Tác',
    amount: 'Giá Trị', startDate: 'Ngày Hiệu Lực', endDate: 'Ngày Hết Hạn', content: 'Nội Dung', paymentType: 'Loại Thanh Toán'
  };
  const newValues = { dept, custodianDept, type, title, partner, amount, startDate, endDate, content, paymentType };
  const changes = [];
  for (const key in fieldLabels) {
    if (String(c[key]) !== String(newValues[key])) {
      changes.push(`${fieldLabels[key]}: "${c[key]}" → "${newValues[key]}"`);
    }
  }

  const editPayload = { ...newValues };
  // Bảng "Các đợt thanh toán" ở form Sửa được điền sẵn từ paymentInstallments hiện có (xem
  // openEditContract() -> renderContractInstallmentsList()) và sửa/thêm/bớt được như lúc Tạo Mới, nhưng
  // trước đây updateContractReq() không hề đọc lại nội dung bảng này để gửi lên server — mọi thay đổi
  // đợt thanh toán trên form BỊ ÂM THẦM BỎ QUA (server vẫn giữ nguyên paymentInstallments cũ), người
  // dùng tưởng đã lưu đợt mới nhưng thực ra không.
  editPayload.paymentInstallments = collectContractInstallments();
  // Trường bổ sung (Biểu Mẫu) — trước đây form Sửa không đọc lại container này (KHÔNG hề gửi customData
  // lên server), nên mọi chỉnh sửa/nhập mới ở trường bổ sung khi Sửa hợp đồng bị ÂM THẦM BỎ QUA, cùng
  // lỗi paymentInstallments đã vá ở trên. Gộp với customData cũ (c.customData) để giữ nguyên giá trị
  // trường kiểu Tải tệp không được chọn lại — cùng khuôn submitInternalPost().
  let customData;
  try {
    customData = { ...(c.customData || {}), ...(await collectDynamicFieldsData('CONTRACT_APPROVAL', 'dynamicFieldsContainer_CONTRACT')) };
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  editPayload.customData = customData;
  if (newFile) {
    let uploaded;
    try {
      uploaded = await uploadFileToServer(newFile, 'contract');
    } catch (err) {
      return alert(`⛔ Tải tệp lên thất bại: ${err.message}`);
    }
    changes.push(`Tệp Đính Kèm: "${c.fileName}" → "${uploaded.fileName}"`);
    editPayload.fileName = uploaded.fileName;
    editPayload.fileType = uploaded.fileType;
    editPayload.fileUrl = uploaded.fileUrl;
  }

  let updated;
  try {
    const result = await callRecordAction('contracts', c.id, 'edit', editPayload);
    updated = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const idx = DB.contracts.findIndex(x => x.id === c.id);
  if (idx !== -1) DB.contracts[idx] = updated;
  logSystemAction(
    'CONTRACT', 'EDIT_CONTRACT',
    changes.length ? `Cập nhật hồ sơ hợp đồng [${c.code}]: ${changes.join('; ')}` : `Cập nhật hồ sơ hợp đồng [${c.code}] (không có trường nào thay đổi)`,
    'SUCCESS', c.code
  );
  alert('✅ Đã cập nhật hồ sơ hợp đồng thành công!');
  cancelEditContract();
  // Thu gọn form lại sau khi lưu thành công (pattern "thu gọn form nhập", 10/2026).
  document.getElementById('contractManageFormWrap').classList.add('hidden');
  renderContracts();
}

function onContractFilterChange() {
  resetListPage('contract');
  renderContracts();
}
function resetContractFilters() {
  document.getElementById('filterDeptContract').value = '';
  document.getElementById('filterContractType').value = '';
  document.getElementById('filterSignedStatusContract').value = '';
  document.getElementById('filterExpiryContract').value = '';
  document.getElementById('filterFromDateContract').value = '';
  document.getElementById('filterToDateContract').value = '';
  document.getElementById('filterKeywordContract').value = '';
  resetListPage('contract');
  renderContracts();
}

// Bấm 1 thẻ dashboard Hợp Đồng — key rỗng/'NEW'/'ADDENDUM' set filterContractType (cùng lúc bỏ lọc
// tài liệu ký); 'SIGNED_PENDING'/'SIGNED_APPROVED' (chỉ có ở Quản Lý HĐ) set filterSignedStatusContract.
function filterContractByCard(key) {
  const map = {
    '': { filterContractType: '', filterSignedStatusContract: '' },
    NEW: { filterContractType: 'NEW', filterSignedStatusContract: '' },
    ADDENDUM: { filterContractType: 'ADDENDUM', filterSignedStatusContract: '' },
    REJECTED: { filterContractType: 'REJECTED', filterSignedStatusContract: '' },
    NEEDS_SUPPLEMENT: { filterContractType: 'NEEDS_SUPPLEMENT', filterSignedStatusContract: '' },
    SIGNED_PENDING: { filterContractType: '', filterSignedStatusContract: 'PENDING' },
    SIGNED_APPROVED: { filterContractType: '', filterSignedStatusContract: 'APPROVED' },
    SIGNED_REJECTED: { filterContractType: '', filterSignedStatusContract: 'REJECTED' }
  };
  const box = document.querySelector('#contractSection .filter-box-details');
  if (box) box.open = true;
  applyDashboardCardFilter(map[key] || {}, 'contract', renderContracts);
}

// Gom 1 hợp đồng GỐC + toàn bộ phụ lục của nó (kể cả bản thân hợp đồng gốc) — cùng mô hình
// getDocFamily() của module Tài liệu.
function getContractFamily(anyContractId) {
  const c = DB.contracts.find(x => x.id === anyContractId);
  if (!c) return [];
  const rootId = c.isAddendum ? c.rootContractId : c.id;
  return DB.contracts.filter(x => x.id === rootId || (x.isAddendum && x.rootContractId === rootId));
}

function toggleContractFamily(rootId) {
  if (expandedContractFamilies.has(rootId)) expandedContractFamilies.delete(rootId);
  else expandedContractFamilies.add(rootId);
  renderContracts();
}

const CONTRACT_PAYMENT_LABELS = { CHUA_THANH_TOAN: 'Chưa thanh toán', CHO_THANH_TOAN: 'Chờ thanh toán', DA_THANH_TOAN: 'Đã thanh toán' };
const CONTRACT_PAYMENT_BADGE_CLS = { CHUA_THANH_TOAN: 'bg-gray-100 text-gray-700', CHO_THANH_TOAN: 'bg-amber-100 text-amber-800', DA_THANH_TOAN: 'bg-green-100 text-green-800' };

function renderContracts() {
  const tbody = document.getElementById('contractTableBody');
  if (!tbody) return;

  const now = new Date();
  const deptFilter = document.getElementById('filterDeptContract')?.value || '';
  const typeFilter = document.getElementById('filterContractType')?.value || '';
  const signedStatusFilter = document.getElementById('filterSignedStatusContract')?.value || '';
  const expiryFilter = document.getElementById('filterExpiryContract')?.value || '';
  const fromDate = document.getElementById('filterFromDateContract')?.value || '';
  const toDate = document.getElementById('filterToDateContract')?.value || '';
  const keyword = (document.getElementById('filterKeywordContract')?.value || '').trim();

  // LÀM GỌN (11/2026, "Việc D"): bỏ bộ lọc client `canViewContractRec()` lỗi thời — tự code lại 1 bản
  // scopeAllows() 3-tham-số không hề biết tới deptViewScopeConfig (extraViewers/managerCanView/mode),
  // đã LỆCH với server (canViewContract(), lib/recordViewScope.js) từ trước đợt này. `DB.contracts`
  // server đã lọc sẵn ĐÚNG phạm vi thật (GET /api/data, filterContractsForUser()) — dùng thẳng, khớp
  // đúng khuôn đã áp cho Tài Liệu/Văn Bản Trình.
  //
  // Thẻ dashboard — đếm trên phạm vi quyền xem, theo đúng luật hiển thị của từng sub-tab (Phê Duyệt:
  // hợp đồng gốc PENDING + phụ lục chưa APPROVED; Quản Lý HĐ: hợp đồng gốc APPROVED + phụ lục APPROVED
  // đếm riêng). Bấm thẻ set filterContractType (và filterSignedStatusContract ở Quản Lý HĐ) rồi lọc lại.
  const scopedContracts = DB.contracts;
  let contractDashCards;
  if (activeContractSubTab === 'APPROVAL') {
    const pendingRoots = scopedContracts.filter(c => !c.isAddendum && c.approvalStatus === 'PENDING');
    const pendingAddenda = scopedContracts.filter(c => c.isAddendum && c.approvalStatus !== 'APPROVED');
    // Bị Từ Chối/Cần Bổ Sung (mục 2 kế hoạch 10/2026): trước đây 2 trạng thái này biến mất khỏi cả Tab
    // Phê Duyệt lẫn Dashboard sau khi người duyệt bấm Từ Chối/Yêu Cầu Bổ Sung — người tạo lẫn người
    // duyệt không còn cách nào thấy lại hồ sơ. DRAFT: coi tương đương NEEDS_SUPPLEMENT (xem statusBadge).
    const rejectedRoots = scopedContracts.filter(c => !c.isAddendum && c.approvalStatus === 'REJECTED');
    const needsSupplementRoots = scopedContracts.filter(c => !c.isAddendum && (c.approvalStatus === 'DRAFT' || c.approvalStatus === 'NEEDS_SUPPLEMENT'));
    contractDashCards = [
      { key: '', label: 'Tổng Chờ Duyệt', count: pendingRoots.length + pendingAddenda.length, colorClass: 'border-l-blue-500' },
      { key: 'NEW', label: 'Hợp Đồng Mới Chờ Duyệt', count: pendingRoots.length, colorClass: 'border-l-yellow-500' },
      { key: 'ADDENDUM', label: 'Phụ Lục Chờ Duyệt', count: pendingAddenda.length, colorClass: 'border-l-indigo-500' },
      { key: 'REJECTED', label: 'Bị Từ Chối', count: rejectedRoots.length, colorClass: 'border-l-red-500' },
      { key: 'NEEDS_SUPPLEMENT', label: 'Cần Bổ Sung', count: needsSupplementRoots.length, colorClass: 'border-l-orange-500' }
    ];
  } else {
    const approvedRoots = scopedContracts.filter(c => !c.isAddendum && c.approvalStatus === 'APPROVED');
    const approvedAddenda = scopedContracts.filter(c => c.isAddendum && c.approvalStatus === 'APPROVED');
    contractDashCards = [
      { key: '', label: 'Tổng Hợp Đồng Đang Quản Lý', count: approvedRoots.length, colorClass: 'border-l-blue-500' },
      { key: 'ADDENDUM', label: 'Phụ Lục Đã Duyệt', count: approvedAddenda.length, colorClass: 'border-l-indigo-500' },
      { key: 'SIGNED_PENDING', label: 'Chờ Duyệt Tài Liệu Ký', count: approvedRoots.filter(c => c.signedFileStatus === 'PENDING').length, colorClass: 'border-l-yellow-500' },
      { key: 'SIGNED_APPROVED', label: 'Đã Duyệt Tài Liệu Ký', count: approvedRoots.filter(c => c.signedFileStatus === 'APPROVED').length, colorClass: 'border-l-green-500' },
      { key: 'SIGNED_REJECTED', label: 'Bị Từ Chối Tài Liệu Ký', count: approvedRoots.filter(c => c.signedFileStatus === 'REJECTED').length, colorClass: 'border-l-red-500' }
    ];
  }
  const activeContractCardKey = signedStatusFilter === 'PENDING' ? 'SIGNED_PENDING' : signedStatusFilter === 'APPROVED' ? 'SIGNED_APPROVED' : signedStatusFilter === 'REJECTED' ? 'SIGNED_REJECTED' : typeFilter;
  document.getElementById('contractDashboardCards').innerHTML = buildDashboardCardsHTML(contractDashCards, activeContractCardKey, 'filterContractByCard');

  // Hợp đồng GỐC ĐÃ APPROVED hiện ở cấp cao nhất tại tab Quản Lý HĐ (phụ lục ĐÃ APPROVED chỉ hiện khi
  // mở rộng — xem toggleContractFamily() — TRỪ KHI filterContractType='ADDENDUM' đang chọn, khi đó hiện
  // thẳng các phụ lục đã duyệt dạng phẳng, tương tự cơ chế filterDocType='VERSION' ở module Tài Liệu).
  // Phụ lục CÒN PENDING (từ chế độ "Bổ Sung Phụ Lục — chờ duyệt" ở tab Phê Duyệt) không có hợp đồng gốc
  // nào để "lồng vào" hiển thị ở tab đó (gốc của nó luôn đã APPROVED, đang nằm ở tab Quản Lý HĐ) — nên
  // hiện THẲNG như 1 dòng độc lập tại tab Phê Duyệt, y hệt hợp đồng gốc PENDING (buildContractRowHTML()
  // đã đủ tổng quát để render đúng, kể cả nút Duyệt/Từ chối).
  const visibleContracts = DB.contracts.filter(c => {
    if (activeContractSubTab === 'MANAGE' && typeFilter === 'ADDENDUM') {
      if (!c.isAddendum || c.approvalStatus !== 'APPROVED') return false;
    } else if (c.isAddendum) {
      if (c.approvalStatus === 'APPROVED') return false;
      if (activeContractSubTab !== 'APPROVAL') return false;
      if (typeFilter === 'NEW') return false;
    } else {
      // LỖI ĐÃ VÁ (mục 2 kế hoạch 10/2026): Tab Phê Duyệt trước đây CHỈ hiện PENDING — hồ sơ vừa bị Từ
      // Chối hoặc Yêu Cầu Bổ Sung (REJECTED/DRAFT/NEEDS_SUPPLEMENT) biến mất khỏi cả 2 tab, kể cả với
      // chính người tạo (nút Sửa không bấm được vì dòng không còn hiển thị ở đâu cả). Mặc định (chưa
      // bấm thẻ nào) vẫn CHỈ hiện PENDING như cũ (đúng số đếm thẻ "Tổng Chờ Duyệt") — 2 trạng thái mới
      // giờ tìm được qua đúng 2 thẻ Dashboard riêng "Bị Từ Chối"/"Cần Bổ Sung" thay vì biến mất hẳn.
      // Người duyệt xem được hồ sơ nhưng KHÔNG có nút Duyệt/Từ chối cho tới khi được gửi lại — xem điều
      // kiện `c.approvalStatus === 'PENDING'` ở nút Duyệt/Từ chối bên dưới.
      if (activeContractSubTab === 'APPROVAL') {
        if (typeFilter === 'REJECTED') {
          if (c.approvalStatus !== 'REJECTED') return false;
        } else if (typeFilter === 'NEEDS_SUPPLEMENT') {
          if (c.approvalStatus !== 'DRAFT' && c.approvalStatus !== 'NEEDS_SUPPLEMENT') return false;
        } else if (c.approvalStatus !== 'PENDING') {
          return false;
        }
      }
      if (activeContractSubTab === 'MANAGE' && c.approvalStatus !== 'APPROVED') return false;
      if (typeFilter === 'ADDENDUM') return false;
    }

    if (deptFilter && c.dept !== deptFilter) return false;
    if (activeContractSubTab === 'MANAGE' && signedStatusFilter && c.signedFileStatus !== signedStatusFilter) return false;
    if (!isInDateRange(c.createdAt, fromDate, toDate)) return false;
    // Mở rộng tìm kiếm (10/2026, theo phản hồi người dùng): soát thêm phòng ban, đơn vị custodian, loại
    // pháp lý và người tạo — không chỉ 3 trường hiển thị sẵn trên bảng.
    if (!matchesKeywordFields([c.code, c.title, c.partner, c.dept, c.custodianDept, c.type, c.creatorName, c.content, ...customDataSearchValues(c.customData)], keyword)) return false;

    if (expiryFilter) {
      const diffDays = Math.ceil((new Date(c.endDate) - now) / (1000 * 60 * 60 * 24));
      if (expiryFilter === 'EXPIRED' && diffDays >= 0) return false;
      if (expiryFilter === 'SOON' && !(diffDays >= 0 && diffDays <= 30)) return false;
      if (expiryFilter === 'ACTIVE' && diffDays <= 30) return false;
    }

    return true;
  });

  document.getElementById('paginationContainer_contract').innerHTML = buildPaginationBoxHTML('contract', 'renderContracts');
  const pageContracts = paginateList('contract', sortByCreatedAtDesc(visibleContracts), 'renderContracts', 'hợp đồng');
  // LỖI ĐÃ VÁ (đợt rà soát v25.1→v25.70): lệch 1 cột so với header thật (contractSection.html có 7 cột
  // LUÔN hiện + 1 cột "Thanh Toán" (#contractPaymentColHeader) chỉ hiện ở sub-tab MANAGE — trước đây
  // dùng 7/6, đúng ra phải 8/7, khiến dòng "Không tìm thấy..." không căn giữa hết chiều ngang bảng.
  const colspan = activeContractSubTab === 'MANAGE' ? 8 : 7;

  if (pageContracts.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${colspan}" class="text-center p-6 text-gray-500 italic">Không tìm thấy hợp đồng phù hợp.</td></tr>`;
    moduleRefreshLastUpdatedLabel('contractsLastUpdated');
    return;
  }

  tbody.innerHTML = pageContracts.map(c => {
    // Chỉ lồng phụ lục ĐÃ APPROVED dưới hợp đồng gốc ở đây — phụ lục còn PENDING hiện độc lập ở tab Phê
    // Duyệt (xem lọc visibleContracts phía trên), không lặp lại ở đây (tab này không có nút Duyệt/Từ
    // chối cho dòng con nên tránh gây hiểu nhầm "đã lên danh sách nhưng bấm gì cũng không được").
    const addenda = activeContractSubTab === 'MANAGE' ? getContractFamily(c.id).filter(x => x.id !== c.id && x.approvalStatus === 'APPROVED') : [];
    const isExpanded = expandedContractFamilies.has(c.id);
    const rootRowHTML = buildContractRowHTML(c, { addendumCount: addenda.length, isExpanded });
    const childRowsHTML = isExpanded ? addenda.map(a => buildContractRowHTML(a, { isChild: true })).join('') : '';
    return rootRowHTML + childRowsHTML;
  }).join('');
  moduleRefreshLastUpdatedLabel('contractsLastUpdated');
}

// "🔄 Làm Mới" TAY DUY NHẤT phủ cả 2 sub-tab Phê Duyệt/Quản Lý HĐ (CÙNG hàm renderContracts() vẽ cả
// 2 — xem setContractSubTab()) — mirror refreshApprovalHubManually() (core-approvalhub.js).
async function refreshContracts() {
  await refreshModuleScreen(document.getElementById('contractsRefreshBtn'), renderContracts);
  moduleRefreshLastUpdatedLabel('contractsLastUpdated');
}

// Dựng 1 dòng <tr> trong Danh Sách Hợp Đồng — dùng chung cho cả hợp đồng gốc (có thể kèm nút mở rộng
// "▸"/badge số phụ lục nếu có) và phụ lục con (thụt lề + icon "↳"), cùng mô hình buildDocRowHTML().
function buildContractRowHTML(c, { addendumCount = 0, isExpanded = false, isChild = false } = {}) {
  let warningBadge = '';
  if (!isChild) {
    const now = new Date();
    const diffDays = Math.ceil((new Date(c.endDate) - now) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) warningBadge = `<span class="px-2 py-0.5 bg-red-100 text-red-800 rounded font-bold text-xs">⚠️ Đã hết hạn (${Math.abs(diffDays)} ngày)</span>`;
    else if (diffDays <= 30) warningBadge = `<span class="px-2 py-0.5 bg-yellow-100 text-yellow-800 rounded font-bold text-xs">⏰ Sắp hết hạn (Còn ${diffDays} ngày)</span>`;
    else warningBadge = `<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-semibold text-xs">✅ Còn hiệu lực</span>`;
  }

  // DRAFT: trạng thái CŨ trước khi có NEEDS_SUPPLEMENT riêng (mục 2 kế hoạch 10/2026) — hồ sơ nào đã bị
  // đưa về DRAFT từ trước đợt vá này (chưa được sửa lại) vẫn hiển thị đúng ở đây, coi 2 giá trị tương
  // đương nhau ở MỌI chỗ hiển thị/lọc trong file này.
  // LỖI ĐÃ VÁ (phản hồi người dùng thật kèm ảnh chụp màn hình, 10/2026): statusBadge trước đây gắn kèm
  // ngay sau tên hợp đồng ở cột "Tên & Đối Tác" (cột 2) — trên màn hình hẹp (điện thoại), cột này thường
  // bị cuộn khuất khỏi tầm nhìn cùng cột "Mã & Loại", khiến người dùng tưởng KHÔNG có trạng thái phê
  // duyệt nào hiển thị (chỉ thấy "Trạng Thái & Cảnh Báo Hết Hạn" — cột đó vốn CHỈ hiện cảnh báo hết hạn,
  // không hề có trạng thái phê duyệt). Đồng thời APPROVED trước đây không có badge nào (rỗng), không rõ
  // ràng bằng 3 trạng thái còn lại. Nay chuyển hẳn statusBadge sang cột "Trạng Thái..." (đứng cùng cảnh
  // báo hết hạn, luôn hiện ngay không cần cuộn ngang) + bổ sung badge rõ ràng cho APPROVED.
  // "bước đã làm/tổng bước" (11/2026, yêu cầu người dùng) — xem chú thích tại
  // getWorkflowStepProgress()/workflowStepProgressText() (core.js).
  const contractStepRatioText = workflowStepProgressText(resolveContractApprovalWorkflow(c), c.currentStep, c.approvalStatus);
  const statusBadge = c.approvalStatus === 'PENDING'
    ? `<span class="px-2 py-0.5 bg-amber-100 text-amber-800 rounded font-bold text-xs">⏳ Bước ${contractStepRatioText}</span>`
    : c.approvalStatus === 'REJECTED'
      ? `<span class="px-2 py-0.5 bg-red-100 text-red-800 rounded font-bold text-xs">❌ Bị từ chối${contractStepRatioText ? ` (bước ${contractStepRatioText})` : ''}</span>`
      : (c.approvalStatus === 'DRAFT' || c.approvalStatus === 'NEEDS_SUPPLEMENT')
        ? `<span class="px-2 py-0.5 bg-orange-100 text-orange-800 rounded font-bold text-xs">✏️ Cần bổ sung — chờ sửa lại</span>`
        : `<span class="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded font-bold text-xs">✅ Đã duyệt${contractStepRatioText ? ` (${contractStepRatioText})` : ''}</span>`;
  const overdueBadge = buildApprovalOverdueBadgeHTML('contracts', c);

  const expandToggleHTML = addendumCount > 0
    ? `<button data-op="toggleContractFamily" data-arg0="${c.id}" class="text-cyan-700 font-bold mr-1">${isExpanded ? '▾' : '▸'}</button><span class="text-[10px] bg-cyan-100 text-cyan-800 px-1.5 py-0.5 rounded-full">${addendumCount} phụ lục</span>`
    : '';

  const codeCell = isChild
    ? `<td class="border p-2 font-mono text-cyan-700 pl-6">↳ ${escapeHtml(c.code)}<br><span class="text-xs text-gray-500 font-normal">Phụ lục</span></td>`
    : `<td class="border p-2 font-mono font-bold text-cyan-800">${expandToggleHTML}${escapeHtml(c.code)}<br><span class="text-xs text-gray-500 font-normal">${escapeHtml(c.type)}</span></td>`;

  const SIGNED_FILE_STATUS_NOTE = {
    PENDING: '<div class="text-[10px] text-amber-700 mt-0.5">📎 Tài liệu ký: ⏳ Chờ duyệt</div>',
    APPROVED: '<div class="text-[10px] text-green-700 mt-0.5">📎 Tài liệu ký: ✅ Đã duyệt</div>',
    REJECTED: '<div class="text-[10px] text-red-700 mt-0.5">📎 Tài liệu ký: ❌ Bị từ chối</div>'
  };
  // Phụ lục CŨNG theo dõi Thanh Toán/Tài liệu ký độc lập với hợp đồng gốc (có thể phát sinh thanh toán
  // riêng) — trước đây cột này (và mọi action Tài liệu ký/Thanh toán bên dưới) chỉ hiện cho dòng GỐC
  // (!isChild), khiến phụ lục đã duyệt xong không có cách nào hoàn tất "Phụ lục hợp đồng đã ký" hay
  // chuyển sang thanh toán dù có phát sinh riêng.
  let paymentCell = '';
  if (activeContractSubTab === 'MANAGE') {
    const paymentTypeNote = c.paymentType === 'PERIODIC' ? '<div class="text-[10px] text-purple-700 mt-0.5">🔁 Định kỳ</div>' : '';
    // Yêu cầu đổi Hình Thức Thanh Toán đang chờ duyệt (mới) — đặt cạnh trạng thái Tài liệu ký cho tự
    // nhiên, vì cùng 1 nhóm người duyệt (contractManageDeptWorkflows[dept]).
    const pendingChangeNote = c.pendingPaymentTypeChange ? '<div class="text-[10px] text-amber-700 mt-0.5 font-bold">⏳ Chờ duyệt đổi hình thức thanh toán</div>' : '';
    paymentCell = `<td class="border p-2"><span class="px-2 py-0.5 rounded font-bold text-xs ${CONTRACT_PAYMENT_BADGE_CLS[c.paymentStatus] || ''}">${CONTRACT_PAYMENT_LABELS[c.paymentStatus] || '-'}</span>${paymentTypeNote}${pendingChangeNote}${SIGNED_FILE_STATUS_NOTE[c.signedFileStatus] || ''}</td>`;
  }

  // Nhãn "Tài liệu ký" đổi thành "...Phụ Lục Hợp Đồng Đã Ký" khi thao tác trên phụ lục, cho rõ ràng —
  // khớp cách IMPORT_ADDENDUM đã đặt tên ở onContractOpModeChange().
  const signedDocNoun = c.isAddendum ? 'Phụ Lục Hợp Đồng Đã Ký' : 'Tài Liệu Ký';

  // canDownloadFile() gốc chỉ nhận 1 dept — hợp đồng có thêm custodianDept cũng được tải, OR thêm 1
  // nhánh nữa ở đây thay vì sửa canDownloadFile() chung (giữ nguyên hành vi cho mọi module khác).
  const canDownloadContractFile = () => canDownloadFile(currentUser, 'contract', c.dept, c.creator) ||
    (!!c.custodianDept && c.custodianDept !== c.dept && canDownloadFile(currentUser, 'contract', c.custodianDept, c.creator));

  const primaryBtnHTML = `<button data-op="runContractAction" data-arg0="${c.id}" data-arg1="detail" class="bg-teal-600 text-white px-2 py-1 rounded text-xs hover:bg-teal-700 font-bold" title="Xem đầy đủ thông tin đã nhập">🔍 Xem chi tiết</button>`;
  const secondaryOptions = [{ value: 'view', label: '👁️ Xem' }];
  if ((c.fileUrl || c.fileData) && canDownloadContractFile()) {
    secondaryOptions.push({ value: 'download', label: '⬇️ Tải' });
  }
  // "Sửa" (các trường ở tab Phê Duyệt, kể cả Đợt Thanh Toán) áp dụng cho CẢ hợp đồng gốc lẫn phụ lục khi
  // còn chưa được duyệt xong — trước đây chặn cứng phụ lục dù editContract() (server) vẫn cho sửa được.
  // LỖI ĐÃ VÁ (re-audit lần 9, mức TB — "module-hopdong.js: nút Sửa không hiện cho admin khi recovery
  // DRAFT/REJECTED/NEEDS_SUPPLEMENT"): editContract() (lib/recordActions.js:65-68) đã mở lối thoát cho
  // ADMIN sửa hồ sơ NHÁP/BỊ TỪ CHỐI/CẦN BỔ SUNG của người tạo đã nghỉ việc — nhưng mirror client ở đây
  // chưa từng theo kịp, khiến tính năng đó KHÔNG THỂ bấm được qua UI (admin không thấy nút "✏️ Sửa").
  // Cùng khuôn `isAdminEscapeStatus` phía server — CHỈ 3 trạng thái này, KHÔNG mở rộng cho PENDING.
  const isAdminEscapeStatus = c.approvalStatus === 'DRAFT' || c.approvalStatus === 'REJECTED' || c.approvalStatus === 'NEEDS_SUPPLEMENT';
  if ((c.creator === currentUser.username || (currentUser.perms?.admin && isAdminEscapeStatus)) && c.approvalStatus !== 'APPROVED') {
    secondaryOptions.push({ value: 'edit', label: '✏️ Sửa' });
  }
  if (!isChild && c.approvalStatus === 'PENDING' && canApproveContractStep(currentUser, c)) {
    secondaryOptions.push({ value: 'approve', label: '✅ Duyệt' });
    secondaryOptions.push({ value: 'reject', label: '❌ Từ chối' });
    secondaryOptions.push({ value: 'requestChanges', label: '🔄 Bổ Sung' });
  }
  if (c.signedFileUrl && canDownloadContractFile()) {
    secondaryOptions.push({ value: 'viewSigned', label: `👁️ Xem ${signedDocNoun}` });
  }
  // "🖨️ Xem/Tải Phiếu Phê Duyệt" (10/2026, theo yêu cầu người dùng — kẹp cùng bản in hợp đồng có watermark
  // khi trình ký để chứng minh đã duyệt nội bộ) — CHỈ hiện ở tab "Quản Lý Hợp Đồng" (activeContractSubTab
  // === 'MANAGE', xác nhận RÕ với người dùng: hồ sơ biến khỏi tab "Phê Duyệt Hợp Đồng" ngay khi
  // approvalStatus chuyển APPROVED nên không có chỗ nào ở tab đó để gắn nút này), chỉ khi hồ sơ THỰC SỰ
  // đi qua quy trình Phê Duyệt (isContractPostApproval loại trừ hồ sơ "📥 Nhập Hợp Đồng/Phụ Lục Đã Ký" —
  // isSignedImport APPROVED ngay, không qua bước duyệt nào, không có gì để in phiếu) + đúng người được
  // xem (canAccessContractApprovalSlip: admin/người tạo/người duyệt).
  if (activeContractSubTab === 'MANAGE' && isContractPostApproval(c) && canAccessContractApprovalSlip(currentUser, c)) {
    secondaryOptions.push({ value: 'viewSlip', label: '👁️ Xem Phiếu Phê Duyệt' });
    secondaryOptions.push({ value: 'downloadSlip', label: '⬇️ Tải Phiếu Phê Duyệt' });
  }
  // "Tải Lại Tài liệu ký" cũng phải mở lại khi signedFileStatus DRAFT (do requestSignedChanges — xem
  // lib/workflowEngine.js contractsSignedFile.supportsRequestChanges), khác REJECTED chỉ ở nhãn nút.
  if (activeContractSubTab === 'MANAGE' && (!c.signedFileUrl || c.signedFileStatus === 'REJECTED' || c.signedFileStatus === 'DRAFT') && canManageContractPaymentClient(currentUser, c)) {
    secondaryOptions.push({ value: 'uploadSigned', label: (c.signedFileStatus === 'REJECTED' || c.signedFileStatus === 'DRAFT') ? `📤 Tải Lại ${signedDocNoun}` : `📤 Tải ${signedDocNoun}` });
  }
  // LỖI ĐÃ VÁ (10/2026, theo báo cáo người dùng "upload lên lại bỏ qua không sử dụng phê duyệt và bypass
  // luôn"): 3 nút Duyệt/Từ Chối/Bổ Sung Tài Liệu Ký trước đây hiện cho BẤT KỲ ai có canManageContractPaymentClient()
  // (quyền quản lý thanh toán/tải tài liệu ký lên — contractCreate theo custodianDept) — SAI đối tượng,
  // không phải người duyệt THẬT của bước (contractManageDeptWorkflows[dept], xem isApproverForContract-
  // ManageWorkflowClient() ngay dưới, mirror đúng server isApproverForContractManageWorkflow()). Hậu quả:
  // CHÍNH người vừa tải tài liệu ký lên (kế toán/custodian) thấy luôn nút Duyệt cho hồ sơ của chính mình,
  // dù không phải sep_duyet/người được cấu hình — bấm vào bị server từ chối 403 nếu không phải admin/đúng
  // approver, nhưng admin (thường cũng là tài khoản custodian/upload) luôn bypass được theo đúng thiết kế
  // admin-override chung toàn hệ thống, tạo cảm giác "duyệt bị bỏ qua". Sửa đúng gate theo approver thật.
  if (activeContractSubTab === 'MANAGE' && c.signedFileStatus === 'PENDING' && isApproverForContractManageWorkflowClient(currentUser, c)) {
    secondaryOptions.push({ value: 'approveSigned', label: `✅ Duyệt ${signedDocNoun}` });
    secondaryOptions.push({ value: 'rejectSigned', label: `❌ Từ Chối ${signedDocNoun}` });
    secondaryOptions.push({ value: 'requestSignedChanges', label: `🔄 Bổ Sung ${signedDocNoun}` });
  }
  // Đổi Hình Thức Thanh Toán (yêu cầu mới) — chỉ người tạo, chỉ khi ĐÃ APPROVED và chưa có yêu cầu nào
  // khác đang chờ (server validate lại toàn bộ, đây chỉ là gate hiện/ẩn nút). HD-05: server còn chặn
  // hẳn khi hợp đồng đã có BẤT KỲ đề nghị thanh toán nào (kể cả đã PAID, xem
  // requestContractPaymentTypeChange() lib/recordActions.js) — phải ẩn nút cùng điều kiện, nếu không
  // nút vẫn hiện rồi luôn bị server từ chối 409. Duyệt/Từ chối yêu cầu này dành cho ĐÚNG nhóm người
  // duyệt "Tài liệu ký" (contractManageDeptWorkflows[dept])/admin.
  if (c.approvalStatus === 'APPROVED' && !c.pendingPaymentTypeChange && c.creator === currentUser.username && !hasAnyPaymentRequestForSourceClient('CONTRACT', c.id)) {
    secondaryOptions.push({ value: 'changePaymentType', label: '✏️ Đổi Hình Thức Thanh Toán' });
  }
  if (c.pendingPaymentTypeChange && isApproverForContractManageWorkflowClient(currentUser, c)) {
    secondaryOptions.push({ value: 'approvePaymentTypeChange', label: '✅ Duyệt Đổi HTTT' });
    secondaryOptions.push({ value: 'rejectPaymentTypeChange', label: '❌ Từ Chối Đổi HTTT' });
  }
  // "🧾 Lập Thanh Toán" — mở khi CHUA_THANH_TOAN (chu kỳ đầu, hoặc "Thanh toán 1 lần" duy nhất) HOẶC khi
  // hợp đồng "Thanh toán định kỳ" đã HOÀN TẤT 1 chu kỳ (DA_THANH_TOAN — xem confirmPaymentInstallment()/
  // routes/records.js ghi ngược CHUA_THANH_TOAN cho paymentType PERIODIC) để bắt đầu chu kỳ MỚI. VẪN ẩn
  // khi đang có đề nghị thanh toán nào chưa PAID (1 chu kỳ dở dang) cho CẢ 2 loại — không cho mở đồng
  // thời 2 chu kỳ, khớp đúng gate ở startContractPayment() (lib/recordActions.js). v15.8: paymentStatus
  // giờ chỉ đổi CHO_THANH_TOAN SAU KHI đề nghị duyệt xong (không còn ngay lúc tạo NHÁP) nên phải kiểm tra
  // thêm hasActivePaymentRequestForSourceClient() (core.js) — trong lúc đề nghị đang DRAFT/PENDING/
  // NEED_INFO, paymentStatus vẫn còn CHUA_THANH_TOAN.
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): thiếu !c.pendingPaymentTypeChange — nút vẫn hiện được
  // trong lúc đang có yêu cầu đổi hình thức thanh toán chờ duyệt, khớp gate MỚI thêm ở
  // startContractPayment() (lib/recordActions.js), tránh tạo đề nghị thanh toán theo hình thức SẮP bị
  // đổi rồi bị server từ chối 409.
  const canStartPaymentCycle = (c.paymentStatus === 'CHUA_THANH_TOAN'
    || (c.paymentType === 'PERIODIC' && c.paymentStatus === 'DA_THANH_TOAN'))
    && !hasActivePaymentRequestForSourceClient('CONTRACT', c.id) && !c.pendingPaymentTypeChange;
  if (activeContractSubTab === 'MANAGE' && c.signedFileStatus === 'APPROVED' && canStartPaymentCycle && canManageContractPaymentClient(currentUser, c)) {
    secondaryOptions.push({ value: 'startPayment', label: '🧾 Lập Thanh Toán' });
  }
  if (currentUser.perms?.admin) secondaryOptions.push({ value: 'delete', label: '🗑️ Xóa' });

  // Phụ lục CÒN CHỜ DUYỆT hiện độc lập (không lồng dưới hợp đồng gốc — xem renderContracts()), ghi rõ
  // thuộc hợp đồng gốc nào để người duyệt không nhầm với hợp đồng mới hoàn toàn.
  const rootRefNote = (c.isAddendum && !isChild)
    ? `<div class="text-xs text-gray-500">📎 Phụ lục của hợp đồng: <span class="font-mono">${escapeHtml(DB.contracts.find(r => r.id === c.rootContractId)?.code || '?')}</span></div>`
    : '';

  return `
    <tr class="hover:bg-gray-50 border-b ${isChild ? 'bg-cyan-50/30' : ''}">
      ${codeCell}
      <td class="border p-2">
        <div class="font-bold text-gray-800">${escapeHtml(c.title)}</div>
        <div class="text-xs text-gray-500">Bên ký kết: ${escapeHtml(c.partner)}</div>
        ${rootRefNote}
      </td>
      <td class="border p-2">
        <div class="font-bold text-purple-700">${(c.amount || 0).toLocaleString('vi-VN')} VNĐ</div>
        <div class="text-xs text-gray-500">${escapeHtml(formatDateVN(c.startDate || ''))} ➔ ${escapeHtml(formatDateVN(c.endDate || ''))}</div>
      </td>
      <td class="border p-2">${escapeHtml(c.dept)}${(c.custodianDept && c.custodianDept !== c.dept) ? `<div class="text-[10px] text-cyan-700 mt-0.5">📌 Theo dõi &amp; TT: ${escapeHtml(c.custodianDept)}</div>` : ''}</td>
      <td class="border p-2 space-y-1"><div>${statusBadge}</div>${overdueBadge ? `<div>${overdueBadge}</div>` : ''}${warningBadge ? `<div>${warningBadge}</div>` : ''}</td>
      ${paymentCell}
      <td class="border p-2 text-center whitespace-nowrap text-gray-500">${c.createdAt ? escapeHtml(c.createdAt) : (c.id ? escapeHtml(new Date(c.id).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })) : '')}</td>
      <td class="border p-2 text-center space-x-1">
        ${buildActionCell(c.id, primaryBtnHTML, secondaryOptions, 'runContractAction')}
      </td>
    </tr>
  `;
}

// Hàm điều phối cho khối "Thao Tác" của Hợp đồng (xem buildActionCell()).
function runContractAction(id, action) {
  switch (action) {
    case 'detail': viewContractDetails(id); break;
    case 'view': viewContract(id); break;
    case 'edit': openEditContract(id); break;
    case 'approve': approveContractAction(id); break;
    case 'reject': rejectContractAction(id); break;
    case 'requestChanges': requestContractChangesAction(id); break;
    case 'uploadSigned': openSignedUploadModal('contracts', id); break;
    case 'viewSigned': viewContractSignedFile(id); break;
    case 'approveSigned': approveContractSignedFileAction(id); break;
    case 'rejectSigned': rejectContractSignedFileAction(id); break;
    case 'requestSignedChanges': requestContractSignedFileChangesAction(id); break;
    case 'changePaymentType': openContractPaymentTypeChangeModal(id); break;
    case 'approvePaymentTypeChange': approveContractPaymentTypeChangeAction(id); break;
    case 'rejectPaymentTypeChange': rejectContractPaymentTypeChangeAction(id); break;
    case 'startPayment': startContractPaymentAction(id); break;
    case 'viewSlip': viewContractApprovalSlip(id); break;
    case 'downloadSlip': downloadContractApprovalSlip(id); break;
    case 'download': {
      const c = DB.contracts.find(x => x.id === id);
      if (!c) return;
      const a = document.createElement('a');
      a.href = attachmentDownloadUrl(c.fileUrl, c.fileData, c.fileName || c.code, c.code);
      a.download = c.fileName || c.code;
      document.body.appendChild(a);
      a.click();
      a.remove();
      break;
    }
    case 'delete': deleteContractAction(id); break;
  }
}

// "Phiếu Phê Duyệt" Hợp Đồng (10/2026) — mirror ĐÚNG khuôn isOperationOrderPostApproval()/
// canAccessOperationOrderApprovalSlip()/buildOperationOrderApprovalSlipHTML() (module-vanhanh.js) và
// isVppRegistrationPostApproval()/... (module-vpp.js). Mục đích: người dùng kẹp phiếu này CÙNG bản in
// hợp đồng gốc (có watermark, in từ Khung Xem Bảo Vệ — tính năng khác, không đụng tới) khi trình ký, để
// chứng minh hợp đồng đã được duyệt nội bộ trước khi ký — vì vậy CHỈ áp dụng cho hồ sơ thực sự đi qua
// quy trình Phê Duyệt (currentStep/history/effectiveSteps được gán ở nhánh "else" của
// lib/createValidation.js contracts.extraValidate), KHÔNG áp dụng cho hồ sơ "📥 Nhập Hợp Đồng/Phụ Lục Đã
// Ký" (isSignedImport — set approvalStatus=APPROVED NGAY LÚC TẠO, KHÔNG set effectiveSteps/history, xem
// chú thích chi tiết tại nhánh isSignedImport trong file đó) vì hồ sơ đó chưa từng đi qua bước duyệt nào
// để có gì mà in phiếu. Dùng Array.isArray(c.effectiveSteps) && c.effectiveSteps.length > 0 làm tín hiệu
// phân biệt — hồ sơ isSignedImport sẽ KHÔNG BAO GIỜ có field này.
function isContractPostApproval(c) {
  return c.approvalStatus === 'APPROVED' && Array.isArray(c.effectiveSteps) && c.effectiveSteps.length > 0;
}

// canAccessContractApprovalSlip: mirror canAccessOperationOrderApprovalSlip()/
// canAccessVppRegistrationApprovalSlip() — admin, người tạo hồ sơ, hoặc người có vai trò duyệt ở bất kỳ
// bước nào của quy trình. resolveContractApprovalWorkflow(c) (core.js) đã tự ưu tiên snapshot
// effectiveSteps/effectiveApprovers của CHÍNH hồ sơ này (nếu có) trước khi rơi về cấu hình theo phòng
// ban hiện tại — dùng thẳng kết quả đó với isApproverForDeptWorkflow() là ĐÚNG người duyệt thật của hồ
// sơ này, khớp cách canApproveContractStep() ở core.js đã làm cho nút Duyệt/Từ chối.
function canAccessContractApprovalSlip(user, c) {
  if (!user || !c) return false;
  if (user.perms?.admin) return true;
  if (c.creator === user.username) return true;
  return isApproverForDeptWorkflow(resolveContractApprovalWorkflow(c), user.username);
}

function buildContractApprovalSlipHTML(c) {
  const wfConfig = resolveContractApprovalWorkflow(c);
  const wf = { steps: wfConfig.steps || [{ order: 1, name: 'Duyệt' }] };
  const signatureColumnsHTML = wf.steps.map(step => buildApprovalSignatureColumnHTML(step, c.history)).join('');

  // contracts KHÔNG có field creatorName riêng (creatorNameField: null, xem lib/createValidation.js) —
  // tra tên qua DB.users theo username, khớp đúng cách approveContractAction() đã làm ở trên.
  const creatorUser = DB.users.find(u => u.username === c.creator);

  const custodianRow = (c.custodianDept && c.custodianDept !== c.dept)
    ? `<tr><td class="as-label">Đơn vị tiếp nhận &amp; thanh toán:</td><td>${escapeHtml(c.custodianDept)}</td></tr>` : '';
  const rootContract = c.isAddendum ? DB.contracts.find(r => r.id === c.rootContractId) : null;
  const addendumRow = c.isAddendum
    ? `<tr><td class="as-label">Loại hồ sơ:</td><td>Phụ lục hợp đồng${rootContract ? ` — thuộc hợp đồng gốc ${escapeHtml(rootContract.code)}` : ''}</td></tr>`
    : '';

  const bodyHTML = `
    <table class="as-field-table">
      <tr><td class="as-label">Tiêu đề:</td><td>${escapeHtml(c.title || '')}</td></tr>
      <tr><td class="as-label">Đối tác:</td><td>${escapeHtml(c.partner || '')}</td></tr>
      <tr><td class="as-label">Loại hợp đồng:</td><td>${escapeHtml(c.type || '')}</td></tr>
      <tr><td class="as-label">Phòng ban đề xuất:</td><td>${escapeHtml(c.dept || '')}</td></tr>
      ${custodianRow}
      <tr><td class="as-label">Giá trị hợp đồng:</td><td>${(c.amount || 0).toLocaleString('vi-VN')} VNĐ</td></tr>
      <tr><td class="as-label">Thời hạn:</td><td>${escapeHtml(formatDateVN(c.startDate || ''))} ➔ ${escapeHtml(formatDateVN(c.endDate || ''))}</td></tr>
      ${addendumRow}
    </table>
    ${c.content ? `<div class="as-section-title">Nội Dung Hợp Đồng</div><table class="as-field-table"><tr><td>${escapeHtml(c.content)}</td></tr></table>` : ''}
  `;

  return buildApprovalSlipShellHTML({
    formCode: c.code,
    title: `Phiếu Phê Duyệt ${c.isAddendum ? 'Phụ Lục Hợp Đồng' : 'Hợp Đồng'}`,
    approvedNote: `✅ Đã phê duyệt hoàn tất trên Hệ thống Văn phòng điện tử — Mã ${c.isAddendum ? 'phụ lục' : 'hợp đồng'}: ${escapeHtml(c.code)}`,
    bodyHTML,
    requesterRoleLabel: 'Người tạo hồ sơ',
    requesterName: creatorUser?.name || c.creator,
    requesterUsername: c.creator,
    requesterTime: `Tạo lúc: ${escapeHtml(c.createdAt || '')}`,
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập và phê duyệt điện tử trên Hệ thống Văn phòng điện tử (VPĐT) — kẹp cùng bản in hợp đồng (có watermark, in từ Khung Xem Bảo Vệ) khi trình ký, để xác nhận hợp đồng đã được phê duyệt nội bộ trước khi ký. Thông tin phê duyệt có thể tra cứu lại trên hệ thống.'
  });
}

function viewContractApprovalSlip(id) {
  const c = DB.contracts.find(item => item.id === id);
  if (!c) return;
  if (!isContractPostApproval(c)) return alert('Chỉ xem được Phiếu Phê Duyệt sau khi hợp đồng đã được phê duyệt hoàn tất qua quy trình Phê Duyệt (không áp dụng cho hồ sơ "Nhập Hợp Đồng/Phụ Lục Đã Ký").');
  if (!canAccessContractApprovalSlip(currentUser, c)) return alert('⛔ Bạn không có quyền xem Phiếu Phê Duyệt của hợp đồng này (chỉ người tạo hồ sơ, người duyệt hoặc admin).');

  document.getElementById('viewModalTitle').innerText = `🖨️ Phiếu Phê Duyệt ${c.isAddendum ? 'Phụ Lục ' : ''}Hợp Đồng (${c.code})`;
  document.getElementById('viewModalSub').innerText = `Phòng ban: ${c.dept} | Đối tác: ${c.partner}`;
  document.getElementById('viewModalFooterInfo').innerText = 'Trạng thái: Đã phê duyệt hoàn tất';

  document.getElementById('viewModalContent').innerHTML = buildContractApprovalSlipHTML(c);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

function downloadContractApprovalSlip(id) {
  const c = DB.contracts.find(item => item.id === id);
  if (!c) return;
  if (!isContractPostApproval(c)) return alert('Chỉ tải được Phiếu Phê Duyệt sau khi hợp đồng đã được phê duyệt hoàn tất qua quy trình Phê Duyệt (không áp dụng cho hồ sơ "Nhập Hợp Đồng/Phụ Lục Đã Ký").');
  if (!canAccessContractApprovalSlip(currentUser, c)) return alert('⛔ Bạn không có quyền tải Phiếu Phê Duyệt của hợp đồng này (chỉ người tạo hồ sơ, người duyệt hoặc admin).');

  const fullHtml = standaloneHtmlRestoreStyles(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Phiếu Phê Duyệt Hợp Đồng - ${escapeHtml(c.code)}</title><style>${APPROVAL_SLIP_CSS}</style></head><body>${buildContractApprovalSlipHTML(c)}</body></html>`);
  const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `PhieuPheDuyet_HopDong_${c.code}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

function deleteContractAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c) return;
  deleteRecordAdminOnly('contracts', id, `${c.isAddendum ? 'phụ lục' : 'hợp đồng'} ${c.code}`, () => {
    DB.contracts = DB.contracts.filter(x => x.id !== id);
    logSystemAction('CONTRACT', 'DELETE_CONTRACT', `Xóa ${c.isAddendum ? 'phụ lục' : 'hợp đồng'} [${c.code} - ${c.title}]`, 'SUCCESS', c.code);
    renderContracts();
  });
}

// Duyệt/Từ chối hợp đồng gốc — qua modal xác nhận Đồng Ý/Hủy dùng chung (showConfirmModal()), server
// tự xác thực lại quyền contractApprove/admin (xem lib/recordActions.js).
// Duyệt/Từ chối hợp đồng gốc/phụ lục — đi qua quy trình Phê Duyệt HĐ theo bước (POST
// /api/workflow/contracts/:id/approve|reject, xem callWorkflowAction()/lib/workflowEngine.js) thay cho
// route /api/records/contracts/:id/approve|reject cũ (quyền phẳng, không có khái niệm bước).
function approveContractAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c) return;
  const approveLabel = resolveStepActionLabel(resolveContractApprovalWorkflow(c), c.currentStep);
  // escapeHtml(approveLabel) trong bodyHTML — actionLabel admin tự gõ, bodyHTML gán qua .innerHTML
  // (showConfirmModal()); title dùng approveLabel gốc là AN TOÀN vì đi qua .innerText.
  showConfirmModal({
    title: `${approveLabel} hợp đồng`,
    bodyHTML: `Bạn có chắc chắn muốn ${escapeHtml(approveLabel.toLowerCase())} hợp đồng "<b>${escapeHtml(c.title)}</b>" (${escapeHtml(c.code)})?${buildApproveCommentFieldHTML()}`,
    // APPROVAL_SIGN_SUFFIX (core.js) — gắn vào ĐÚNG nút bấm thật sự (confirmLabel), không gắn title/
    // bodyHTML phía trên (tránh lặp chữ "Ký Điện Tử" trong cùng 1 hộp thoại).
    confirmLabel: approveLabel + APPROVAL_SIGN_SUFFIX,
    // Xác thực lại (mật khẩu/OTP/PIN) trước khi Duyệt — khớp đúng cách approveDoc() ở trên, mở rộng
    // withApprovalAuth() ra cả 7 module dùng chung engine phê duyệt (trước đây Hợp Đồng không có).
    onConfirm: () => withApprovalAuth(async () => {
      const comment = readApproveCommentInput();
      let result;
      try {
        result = await callWorkflowAction('contracts', id, 'approve', { comment });
      } catch (err) {
        return alert(`⛔ ${err.message}`);
      }
      const updated = result.item;
      const transition = result.transition;
      const idx = DB.contracts.findIndex(x => x.id === id);
      if (idx !== -1) DB.contracts[idx] = updated;
      logSystemAction('CONTRACT', 'APPROVE_CONTRACT', `Phê duyệt hợp đồng [${updated.code} - ${updated.title}]`, 'SUCCESS', updated.code);

      let msg = '✅ Đã ghi nhận phê duyệt của bạn!';
      if (transition.type === 'COMPLETED') {
        msg = '✅ Phê duyệt hợp đồng thành công (đã ký điện tử)!';
        notifyUsersByEmail('CONTRACT', 'NOTIFY_APPROVED', updated.code, [updated.creator],
          `[VPDT] Hợp đồng ${updated.code} đã được phê duyệt`,
          `Hợp đồng "${updated.title}" (${updated.code}) đã được phê duyệt và chuyển sang "Quản Lý Hợp Đồng & Giấy Phép".`);
      } else if (transition.type === 'ADVANCED') {
        msg = getStepAdvanceMessage(transition.stepApprovers);
        if (transition.nextApprovers.length) {
          // contracts KHÔNG có field creatorName riêng (xem lib/createValidation.js, creatorNameField:
          // null — khác mọi module khác) — tra tên qua DB.users theo updated.creator (username).
          const creatorUser = DB.users.find(u => u.username === updated.creator);
          notifyUsersByEmail('CONTRACT', 'NOTIFY_APPROVAL_NEEDED', updated.code, transition.nextApprovers,
            `[VPDT] Hợp đồng ${updated.code} cần bạn phê duyệt`,
            buildApprovalNeededEmailBody({
              ticketType: 'Hợp Đồng', ticketNumber: updated.code, summary: updated.title,
              creatorName: creatorUser?.name, creatorDept: updated.dept, createdAt: updated.createdAt,
              stepName: transition.nextStepName
            }));
        }
      } else if (transition.type === 'PARTIAL_APPROVE') {
        msg = '✅ Đã ghi nhận phê duyệt của bạn (đã ký điện tử) — đang chờ các đồng phê duyệt còn lại ở bước này.';
      }
      showApprovalToast(msg);
      renderContracts();
      refreshApprovalSurfaces();
    })
  });
}

function rejectContractAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c) return;
  const reason = prompt('Nhập lý do từ chối hợp đồng:');
  if (reason === null) return;
  if (!reason.trim()) return alert('⛔ Vui lòng nhập lý do từ chối!');
  showConfirmModal({
    title: 'Từ chối hợp đồng',
    bodyHTML: `Bạn có chắc chắn muốn từ chối hợp đồng "<b>${escapeHtml(c.title)}</b>"?<br><span class="text-xs text-gray-500">Lý do: ${escapeHtml(reason.trim())}</span>`,
    confirmLabel: 'Từ Chối',
    onConfirm: async () => {
      let result;
      try {
        result = await callWorkflowAction('contracts', id, 'reject', { comment: reason.trim() });
      } catch (err) {
        return alert(`⛔ ${err.message}`);
      }
      const updated = result.item;
      const idx = DB.contracts.findIndex(x => x.id === id);
      if (idx !== -1) DB.contracts[idx] = updated;
      logSystemAction('CONTRACT', 'REJECT_CONTRACT', `Từ chối hợp đồng [${updated.code} - ${updated.title}] - Lý do: ${reason.trim()}`, 'WARNING', updated.code);
      notifyUsersByEmail('CONTRACT', 'NOTIFY_REJECTED', updated.code, [updated.creator],
        `[VPDT] Hợp đồng ${updated.code} đã bị từ chối`,
        `Hợp đồng "${updated.title}" (${updated.code}) đã bị từ chối.`,
        reason.trim());
      showApprovalToast('❌ Đã từ chối hợp đồng!');
      renderContracts();
      refreshApprovalSurfaces();
    }
  });
}

// Duyệt/Từ chối "Tài liệu ký" — quy trình RIÊNG của sub module Quản Lý HĐ theo phòng ban (module key
// ảo "contractsSignedFile", POST /api/workflow/contractsSignedFile/:id/approve|reject — xem
// lib/workflowEngine.js). Chỉ khi APPROVED (đủ hết các bước) mới mở được nút "💰 Chuyển Sang Thanh Toán".
function approveContractSignedFileAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c) return;
  const approveLabel = resolveStepActionLabel(resolveContractManageWorkflow(c), c.signedFileCurrentStep);
  // escapeHtml(approveLabel) trong bodyHTML — actionLabel admin tự gõ, bodyHTML gán qua .innerHTML
  // (showConfirmModal()); title dùng approveLabel gốc là AN TOÀN vì đi qua .innerText.
  showConfirmModal({
    title: `${approveLabel} tài liệu ký`,
    bodyHTML: `Bạn có chắc chắn muốn ${escapeHtml(approveLabel.toLowerCase())} tài liệu ký của hợp đồng "<b>${escapeHtml(c.title)}</b>" (${escapeHtml(c.code)})?${buildApproveCommentFieldHTML()}`,
    // APPROVAL_SIGN_SUFFIX (core.js) — xem chú thích ở approveContractAction() ngay trên.
    confirmLabel: approveLabel + APPROVAL_SIGN_SUFFIX,
    onConfirm: () => withApprovalAuth(async () => {
      const comment = readApproveCommentInput();
      let result;
      try {
        result = await callWorkflowAction('contractsSignedFile', id, 'approve', { comment });
      } catch (err) {
        return alert(`⛔ ${err.message}`);
      }
      const updated = result.item;
      const transition = result.transition;
      const idx = DB.contracts.findIndex(x => x.id === id);
      if (idx !== -1) DB.contracts[idx] = updated;
      logSystemAction('CONTRACT', 'APPROVE_CONTRACT_SIGNED_FILE', `Duyệt tài liệu ký hợp đồng [${updated.code} - ${updated.title}]`, 'SUCCESS', updated.code);

      let msg = '✅ Đã ghi nhận phê duyệt của bạn!';
      if (transition.type === 'COMPLETED') msg = '✅ Duyệt tài liệu ký thành công (đã ký điện tử) — có thể chuyển sang thanh toán!';
      else if (transition.type === 'ADVANCED') msg = getStepAdvanceMessage(transition.stepApprovers);
      else if (transition.type === 'PARTIAL_APPROVE') msg = '✅ Đã ghi nhận phê duyệt của bạn (đã ký điện tử) — đang chờ các đồng phê duyệt còn lại ở bước này.';
      showApprovalToast(msg);
      renderContracts();
      refreshApprovalSurfaces();
    })
  });
}

function rejectContractSignedFileAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c) return;
  const reason = prompt('Nhập lý do từ chối tài liệu ký:');
  if (reason === null) return;
  if (!reason.trim()) return alert('⛔ Vui lòng nhập lý do từ chối!');
  showConfirmModal({
    title: 'Từ chối tài liệu ký',
    bodyHTML: `Bạn có chắc chắn muốn từ chối tài liệu ký của hợp đồng "<b>${escapeHtml(c.title)}</b>"?<br><span class="text-xs text-gray-500">Lý do: ${escapeHtml(reason.trim())}</span>`,
    confirmLabel: 'Từ Chối',
    onConfirm: async () => {
      let result;
      try {
        result = await callWorkflowAction('contractsSignedFile', id, 'reject', { comment: reason.trim() });
      } catch (err) {
        return alert(`⛔ ${err.message}`);
      }
      const updated = result.item;
      const idx = DB.contracts.findIndex(x => x.id === id);
      if (idx !== -1) DB.contracts[idx] = updated;
      logSystemAction('CONTRACT', 'REJECT_CONTRACT_SIGNED_FILE', `Từ chối tài liệu ký hợp đồng [${updated.code} - ${updated.title}] - Lý do: ${reason.trim()}`, 'WARNING', updated.code);
      showApprovalToast('❌ Đã từ chối tài liệu ký!');
      renderContracts();
      refreshApprovalSurfaces();
    }
  });
}

// "Bổ Sung" (REQUEST_CHANGES) — khác Từ Chối: đưa hồ sơ về NHÁP (approvalStatus='DRAFT') thay vì
// REJECTED hẳn, người tạo SỬA LẠI (editContract() ở lib/recordActions.js đã tự đưa DRAFT/REJECTED về
// PENDING/bước 1 khi lưu — xem "Sửa xong thì coi như nộp lại từ đầu quy trình duyệt") rồi lưu là coi
// như gửi lại ngay, không cần thao tác "Gửi" riêng như Tài Liệu/Đăng Ký Xe/Mua Bán-Sửa Chữa-Đầu
// Tư/Văn Bản Trình (4 module đó vốn không có sẵn 1 form "Sửa" tái dùng được).
function requestContractChangesAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c) return;
  const reason = prompt('Nhập lý do cần bổ sung — hợp đồng sẽ chuyển sang trạng thái "Cần bổ sung" để người tạo sửa lại:');
  if (reason === null) return;
  if (!reason.trim()) return alert('⛔ Vui lòng nhập lý do cần bổ sung!');
  showConfirmModal({
    title: '🔄 Yêu Cầu Bổ Sung',
    bodyHTML: `<p>Chuyển hợp đồng "<b>${escapeHtml(c.title)}</b>" (${escapeHtml(c.code)}) sang trạng thái "Cần bổ sung" để người tạo sửa lại?</p><p class="mt-2 italic text-gray-600">Lý do: "${escapeHtml(reason.trim())}"</p>`,
    confirmLabel: 'Yêu Cầu Bổ Sung',
    onConfirm: async () => {
      let result;
      try {
        result = await callWorkflowAction('contracts', id, 'request-changes', { comment: reason.trim() });
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const updated = result.item;
      const idx = DB.contracts.findIndex(x => x.id === id);
      if (idx !== -1) DB.contracts[idx] = updated;
      logSystemAction('CONTRACT', 'REQUEST_CHANGES', `Yêu cầu bổ sung hợp đồng [${updated.code} - ${updated.title}] - Lý do: ${reason.trim()}`, 'WARNING', updated.code);
      notifyUsersByEmail('CONTRACT', 'NOTIFY_REQUEST_CHANGES', updated.code, [updated.creator],
        `[VPDT] Hợp đồng ${updated.code} cần bổ sung/chỉnh sửa`,
        `Hợp đồng "${updated.title}" (${updated.code}) của bạn cần được sửa lại. Vui lòng vào mục Hợp Đồng để sửa (nút "✏️ Sửa") — hệ thống tự gửi lại khi lưu.`,
        reason.trim());
      alert('✅ Đã yêu cầu bổ sung — hợp đồng đã chuyển về NHÁP để người tạo sửa lại!');
      renderContracts();
      refreshApprovalSurfaces();
    }
  });
}

function requestContractSignedFileChangesAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c) return;
  const reason = prompt('Nhập lý do cần bổ sung Tài liệu ký — sẽ được trả về NHÁP để tải lại:');
  if (reason === null) return;
  if (!reason.trim()) return alert('⛔ Vui lòng nhập lý do cần bổ sung!');
  showConfirmModal({
    title: '🔄 Yêu Cầu Bổ Sung Tài Liệu Ký',
    bodyHTML: `<p>Trả Tài liệu ký của hợp đồng "<b>${escapeHtml(c.title)}</b>" về NHÁP để tải lại?</p><p class="mt-2 italic text-gray-600">Lý do: "${escapeHtml(reason.trim())}"</p>`,
    confirmLabel: 'Yêu Cầu Bổ Sung',
    onConfirm: async () => {
      let result;
      try {
        result = await callWorkflowAction('contractsSignedFile', id, 'request-changes', { comment: reason.trim() });
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const updated = result.item;
      const idx = DB.contracts.findIndex(x => x.id === id);
      if (idx !== -1) DB.contracts[idx] = updated;
      logSystemAction('CONTRACT', 'REQUEST_CHANGES_SIGNED_FILE', `Yêu cầu bổ sung tài liệu ký hợp đồng [${updated.code}] - Lý do: ${reason.trim()}`, 'WARNING', updated.code);
      alert('✅ Đã yêu cầu bổ sung — Tài liệu ký đã chuyển về NHÁP, có thể tải lại!');
      renderContracts();
      refreshApprovalSurfaces();
    }
  });
}

// Tải lên "Tài liệu ký" (bản cứng đã ký) — nút Thanh Toán chỉ hiện SAU khi có tệp này (đúng req #5).
// Modal tải "Tài liệu ký" DÙNG CHUNG cho Hợp đồng (contracts) và Mua Bán/Sửa Chữa/Đầu Tư (officeReqs)
// — chỉ khác collection/route đích, cùng 1 hành vi (xem uploadContractSignedFile()/
// uploadOfficeSignedFile() ở lib/recordActions.js).
let signedUploadTarget = null; // { module: 'contracts'|'officeReqs', id }
function openSignedUploadModal(module, id) {
  const list = module === 'contracts' ? DB.contracts : DB.officeReqs;
  const item = list.find(x => x.id === id);
  if (!item) return;
  signedUploadTarget = { module, id };
  // Đổi tiêu đề modal thành "Tải Lên Phụ Lục Hợp Đồng Đã Ký" khi thao tác trên phụ lục hợp đồng — rõ
  // ràng hơn (Mua Bán/Sửa Chữa/Đầu Tư dùng chung modal này không có khái niệm phụ lục nên luôn giữ
  // nhãn gốc).
  document.getElementById('signedUploadModalTitle').innerText = (module === 'contracts' && item.isAddendum)
    ? '📤 Tải Lên Phụ Lục Hợp Đồng Đã Ký' : '📤 Tải Lên Tài Liệu Ký';
  document.getElementById('signedUploadSub').innerText = `${item.code} — ${item.title}`;
  const signedFileInput = document.getElementById('signedUploadFile');
  signedFileInput.value = '';
  const signedAllowed = (DB.uploadFileTypeConfig || {})[module === 'contracts' ? 'contract' : 'office'];
  if (Array.isArray(signedAllowed) && signedAllowed.length) signedFileInput.setAttribute('accept', signedAllowed.join(','));
  // Chỉ Hợp đồng có bộ trường bổ sung riêng cho bước Tải Tài Liệu Ký (CONTRACT_MANAGE, xem FORM_TABS) —
  // Mua Bán/Sửa Chữa/Đầu Tư dùng chung modal này nhưng không có bộ trường riêng cho bước này.
  if (module === 'contracts') {
    renderDynamicInputsForModule('CONTRACT_MANAGE', 'signedUploadDynamicFields');
  } else {
    document.getElementById('signedUploadDynamicFields').innerHTML = '';
  }
  document.getElementById('signedUploadModal').classList.remove('hidden');
}
function closeSignedUploadModal() {
  signedUploadTarget = null;
  document.getElementById('signedUploadModal').classList.add('hidden');
}
async function submitSignedUpload() {
  if (!signedUploadTarget) return;
  const { module, id } = signedUploadTarget;
  const list = module === 'contracts' ? DB.contracts : DB.officeReqs;
  const item = list.find(x => x.id === id);
  if (!item) return;
  const file = document.getElementById('signedUploadFile').files[0];
  if (!file) return alert('⛔ Vui lòng chọn tệp tài liệu ký!');

  let uploaded;
  try {
    uploaded = await uploadFileToServer(file, module === 'contracts' ? 'contract' : 'office');
  } catch (err) {
    return alert(`⛔ Tải tệp lên thất bại: ${err.message}`);
  }

  let customData = {};
  if (module === 'contracts') {
    try {
      customData = await collectDynamicFieldsData('CONTRACT_MANAGE', 'signedUploadDynamicFields');
    } catch (err) {
      return alert(`⛔ ${err.message}`);
    }
  }

  let updated;
  try {
    const result = await callRecordAction(module, id, 'upload-signed', { fileName: uploaded.fileName, fileType: uploaded.fileType, fileUrl: uploaded.fileUrl, customData });
    updated = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const idx = list.findIndex(x => x.id === id);
  if (idx !== -1) list[idx] = updated;
  const logModule = module === 'contracts' ? 'CONTRACT' : 'OFFICE';
  logSystemAction(logModule, 'UPLOAD_SIGNED_FILE', `Tải lên tài liệu ký cho [${updated.code}]`, 'SUCCESS', updated.code);
  closeSignedUploadModal();
  if (module === 'contracts') {
    renderContracts();
    alert('✅ Đã tải lên tài liệu ký. Tài liệu cần được duyệt (Hộp thư "✅ Phê Duyệt") trước khi chuyển sang thanh toán.');
  } else {
    renderOfficeReqs();
    alert('✅ Đã tải lên tài liệu ký. Vui lòng bấm nút "💰 Chuyển Sang Thanh Toán" để tiếp tục.');
  }
}

// Bấm "🧾 Lập Thanh Toán" giờ KHÔNG còn tạo thẳng đề nghị PENDING nữa — server (startContractPayment(),
// lib/recordActions.js) trả về đề nghị ở trạng thái DRAFT (số tiền từng đợt CHƯA bắt buộc), điều hướng
// người dùng sang sub-tab "🗂️ Quản Lý Thanh Toán" (module Tổng Hợp > Thanh Toán) để tự lập/sửa các đợt
// rồi mới "Chuyển Xác Nhận Thanh Toán" — khớp đúng luồng nghiệp vụ mới, khác hẳn "Xác Nhận Đề Nghị Thanh
// Toán" (đó là bước duyệt SAU KHI đã gửi). pendingManagePaymentFocusId (core.js) ghi lại id đề nghị vừa
// tạo để renderPaymentManageTab() tự mở sẵn đúng dòng này ngay khi vào tab.
function startContractPaymentAction(id) {
  const c = DB.contracts.find(x => x.id === id);
  if (!c) return;
  showConfirmModal({
    title: 'Lập thanh toán',
    bodyHTML: `Chuyển hợp đồng "<b>${escapeHtml(c.title)}</b>" (${escapeHtml(c.code)}) sang trạng thái "Chờ thanh toán" và lập đề nghị thanh toán?`,
    confirmLabel: 'Lập Thanh Toán',
    onConfirm: async () => {
      // "Thanh toán định kỳ"/hợp đồng cũ chưa có paymentType — server (splitPaymentDraftsByInstallment(),
      // lib/recordActions.js) giờ trả về NHIỀU bản ghi nháp (1 bản ghi/đợt, cùng cycleGroupId) thay vì 1
      // — "Thanh toán 1 lần" vẫn CHỈ 1 bản ghi như cũ. result.paymentRequests LUÔN là mảng (kể cả 1 phần
      // tử), paymentRequest (số ít) giữ để tương thích ngược chỗ nào còn đọc field cũ.
      let updated, paymentRequests;
      try {
        const result = await callRecordAction('contracts', id, 'start-payment', {});
        updated = result.item;
        paymentRequests = result.paymentRequests || (result.paymentRequest ? [result.paymentRequest] : []);
      } catch (err) {
        return alert(`⛔ ${err.message}`);
      }
      const idx = DB.contracts.findIndex(x => x.id === id);
      if (idx !== -1) DB.contracts[idx] = updated;
      paymentRequests.slice().reverse().forEach(pr => DB.paymentRequests.unshift(pr));
      logSystemAction('CONTRACT', 'START_CONTRACT_PAYMENT', `Chuyển hợp đồng [${updated.code}] sang chờ thanh toán (lập ${paymentRequests.length > 1 ? paymentRequests.length + ' đề nghị nháp theo đợt' : 'đề nghị nháp'})`, 'SUCCESS', updated.code);
      renderContracts();
      pendingManagePaymentFocusId = paymentRequests[0] ? paymentRequests[0].id : null;
      switchTab('office');
      setOfficeSubTab('PAYMENT');
      setPaymentSubTab('MANAGE');
    }
  });
}

function startOfficePaymentAction(id) {
  const o = DB.officeReqs.find(x => x.id === id);
  if (!o) return;
  showConfirmModal({
    title: 'Chuyển sang thanh toán',
    bodyHTML: `Chuyển đề xuất "<b>${escapeHtml(o.title)}</b>" (${escapeHtml(o.code)}) sang trạng thái "Chờ thanh toán"?`,
    confirmLabel: 'Chuyển Thanh Toán',
    onConfirm: async () => {
      // officeReqs KHÔNG có khái niệm ONE_TIME — startOfficePayment() LUÔN tách mỗi đợt thành 1 bản ghi
      // nháp riêng (splitPaymentDraftsByInstallment(), cùng cycleGroupId) — xem chú thích tương tự ở
      // startContractPaymentAction() phía trên.
      let updated, paymentRequests;
      try {
        const result = await callRecordAction('officeReqs', id, 'start-payment', {});
        updated = result.item;
        paymentRequests = result.paymentRequests || (result.paymentRequest ? [result.paymentRequest] : []);
      } catch (err) {
        return alert(`⛔ ${err.message}`);
      }
      const idx = DB.officeReqs.findIndex(x => x.id === id);
      if (idx !== -1) DB.officeReqs[idx] = updated;
      paymentRequests.slice().reverse().forEach(pr => DB.paymentRequests.unshift(pr));
      logSystemAction('OFFICE', 'START_OFFICE_PAYMENT', `Chuyển đề xuất [${updated.code}] sang chờ thanh toán (lập ${paymentRequests.length > 1 ? paymentRequests.length + ' đề nghị nháp theo đợt' : 'đề nghị nháp'})`, 'SUCCESS', updated.code);
      renderOfficeReqs();
      // startOfficePayment() giờ LUÔN tạo NHÁP (khớp đúng Hợp đồng ở trên) — điều hướng sang "🗂️ Quản Lý
      // Thanh Toán" để đính kèm "Hồ Sơ Đề Nghị Thanh Toán" rồi "Chuyển Xác Nhận Thanh Toán", thay vì nằm
      // im trong danh sách officeReqs (TRƯỚC ĐÂY đi thẳng PENDING nên không cần điều hướng).
      pendingManagePaymentFocusId = paymentRequests[0] ? paymentRequests[0].id : null;
      switchTab('office');
      setOfficeSubTab('PAYMENT');
      setPaymentSubTab('MANAGE');
    }
  });
}

