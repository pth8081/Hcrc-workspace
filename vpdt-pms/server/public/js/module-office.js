// ==========================================
// 7. MODULE PHÊ DUYỆT VĂN PHÒNG (OFFICE MODULE)
// ==========================================

// "Thu gọn form nhập" (10/2026) — #officeForm ẩn mặc định (class "hidden" tĩnh ở officeSection.html),
// mở qua nút "+ Tạo Đề Xuất" (btnOfficeFormNew) cạnh tiêu đề, đóng qua nút "✕ Thu Gọn" trong form.
// setOfficeSubTab() (core.js) vẫn tự lo việc đổi field/bảng theo subTab mỗi lần bấm sub-tab — KHÔNG
// đụng vào logic đó. Ở đây chỉ cần đảm bảo bảng "Danh Sách Hạng Mục" (officeItems) có đúng 1 dòng
// trống khi mở form lúc đang ở phân hệ Mua Sắm mà bảng đang trống (VD mở lại sau khi đã đóng form mà
// KHÔNG đổi sub-tab, nên setOfficeSubTab() không tự chạy lại addOfficeItemRow()).
function openOfficeForm() {
  if (activeOfficeSubTab === 'MUA_BAN' && officeItems.length === 0) addOfficeItemRow();
  document.getElementById('officeForm').classList.remove('hidden');
}
function closeOfficeForm() {
  document.getElementById('officeForm').classList.add('hidden');
}

// --- Bảng nhiều hạng mục cho phiếu Đề Nghị Mua Sắm (Mẫu BM-TS01) ---
function addOfficeItemRow() {
  officeItems.push({ name: '', model: '', unit: '', qty: 0, unitPrice: 0, note: '' });
  renderOfficeItemsTable();
}

function removeOfficeItemRow(idx) {
  officeItems.splice(idx, 1);
  renderOfficeItemsTable();
}

function updateOfficeItemField(idx, field, value) {
  if (!officeItems[idx]) return;
  // unitPrice là ô money-input (đã tự chèn dấu chấm hàng nghìn qua listener "input" chung trên
  // document) — "value" tới đây (bắt trước khi delegate formatter chạy tới document, xem thứ tự
  // bubbling) có thể đã chứa dấu chấm hiển thị từ lần gõ trước, nên PHẢI lọc bỏ ký tự không phải số
  // (Number(...replace(/\D/g,'')...)) thay vì parseFloat() — parseFloat("10.000") sẽ hiểu nhầm dấu
  // chấm là dấu thập phân, cho ra 10 thay vì 10000.
  if (field === 'qty') officeItems[idx][field] = parseFloat(value) || 0;
  else if (field === 'unitPrice') officeItems[idx][field] = Number(String(value || '').replace(/\D/g, '')) || 0;
  else officeItems[idx][field] = value;
  // Chỉ cập nhật ô Thành Tiền của đúng dòng đang sửa + tổng cộng, không render lại toàn bảng để
  // tránh mất focus/con trỏ đang gõ dở ở các dòng khác.
  const amountCell = document.getElementById(`officeItemAmount_${idx}`);
  if (amountCell) amountCell.innerText = ((officeItems[idx].qty || 0) * (officeItems[idx].unitPrice || 0)).toLocaleString('vi-VN');
  recalcOfficeItemsTotal();
}

// Chỉ cộng dồn dòng HỢP LỆ (có Tên tài sản + Số lượng > 0) — khớp đúng điều kiện lọc validItems ở
// submitOfficeReq() (nơi thực sự lưu amount). Trước đây hàm này cộng cả dòng thiếu Tên tài sản, khiến
// "Tổng Dự Toán" hiển thị trên form cao hơn số tiền thực sự được ghi nhận khi gửi.
function recalcOfficeItemsTotal() {
  const total = officeItems.filter(it => (it.name || '').trim() && it.qty > 0).reduce((sum, it) => sum + (it.qty || 0) * (it.unitPrice || 0), 0);
  const el = document.getElementById('officeItemsTotalDisplay');
  if (el) el.innerText = total.toLocaleString('vi-VN');
  return total;
}

function renderOfficeItemsTable() {
  const tbody = document.getElementById('officeItemsTableBody');
  if (!tbody) return;
  tbody.innerHTML = officeItems.map((it, idx) => `
    <tr>
      <td class="border p-1 text-center">${idx + 1}</td>
      <td class="border p-1"><input value="${escapeHtml(it.name)}" data-op-input="updateOfficeItemField" data-arg0="${idx}" data-arg1="name" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Tên tài sản"></td>
      <td class="border p-1"><input value="${escapeHtml(it.model)}" data-op-input="updateOfficeItemField" data-arg0="${idx}" data-arg1="model" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Model"></td>
      <td class="border p-1"><input value="${escapeHtml(it.unit)}" data-op-input="updateOfficeItemField" data-arg0="${idx}" data-arg1="unit" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Cái/Bộ..."></td>
      <td class="border p-1"><input type="number" value="${it.qty || ''}" data-op-input="updateOfficeItemField" data-arg0="${idx}" data-arg1="qty" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none"></td>
      <td class="border p-1"><input type="text" inputmode="numeric" value="${formatMoneyDisplay(it.unitPrice)}" data-op-input="updateOfficeItemField" data-arg0="${idx}" data-arg1="unitPrice" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none money-input"></td>
      <td class="border p-1 text-right font-semibold" id="officeItemAmount_${idx}">${((it.qty || 0) * (it.unitPrice || 0)).toLocaleString('vi-VN')}</td>
      <td class="border p-1"><input value="${escapeHtml(it.note)}" data-op-input="updateOfficeItemField" data-arg0="${idx}" data-arg1="note" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Ghi chú"></td>
      <td class="border p-1 text-center"><button type="button" data-op="removeOfficeItemRow" data-arg0="${idx}" class="text-red-600 font-bold hover:text-red-800" title="Xoá dòng">✕</button></td>
    </tr>
  `).join('');
  recalcOfficeItemsTotal();
}

async function submitOfficeReq(e) {
  e.preventDefault();
  const code = document.getElementById('offCode').value.trim();
  const dept = document.getElementById('offDept').value;
  const title = document.getElementById('offTitle').value.trim();
  const reason = document.getElementById('offReason').value.trim();
  const isMuaSam = activeOfficeSubTab === 'MUA_BAN';

  if (DB.officeReqs.some(o => o.code === code)) {
    return alert('Mã phiếu đề xuất văn phòng đã tồn tại!');
  }

  let qty = '', amount = 0, supplier = '', usageTime = '', items = null;

  if (isMuaSam) {
    const validItems = officeItems.filter(it => it.name.trim() && it.qty > 0);
    if (validItems.length === 0) {
      return alert('Vui lòng nhập ít nhất 1 hạng mục hợp lệ (có Tên tài sản và Số lượng > 0)!');
    }
    items = validItems.map(it => ({ ...it, amount: it.qty * it.unitPrice }));
    amount = recalcOfficeItemsTotal();
    usageTime = document.getElementById('offUsageTime').value.trim();
  } else {
    qty = document.getElementById('offQty').value.trim();
    amount = getMoneyValue(document.getElementById('offAmount'));
    supplier = document.getElementById('offSupplier').value.trim();
  }

  // Kỹ Thuật Xác Nhận (11/2026, CHỈ Sửa Chữa VP) — bắt buộc chọn loại + người xác nhận hợp lệ (đã lọc
  // theo đúng quyền officeFixTechIT/officeFixTechMechanical qua onOfficeTechTypeChange(), module-office.js).
  // Server (lib/createValidation.js officeReqs.extraValidate) validate lại toàn bộ, đây chỉ là chặn sớm
  // phía client cho trải nghiệm tốt hơn.
  let techType = '', techAssignedTo = '';
  if (activeOfficeSubTab === 'SUA_CHUA') {
    techType = document.getElementById('offTechType').value;
    techAssignedTo = document.getElementById('offTechAssignedToUsername').value.trim();
    if (!techType || !techAssignedTo) {
      return alert('Vui lòng chọn Loại Kỹ Thuật Xác Nhận và Người Xác Nhận Kỹ Thuật hợp lệ (chọn đúng từ danh sách gợi ý)!');
    }
  }

  let customData;
  try {
    customData = await collectDynamicFieldsData(activeOfficeSubTab);
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  // Tệp Đính Kèm Đề Xuất — TUỲ CHỌN, áp dụng chung cho cả Mua Bán/Sửa Chữa (mirror ĐÚNG extraFilesInput
  // ở doSubmitSubmissionReq(), module-vanbantrinh.js).
  const officeExtraFilesInput = document.getElementById('officeExtraFiles');
  let officeExtraFiles = [];
  if (officeExtraFilesInput.files && officeExtraFilesInput.files.length > 0) {
    try {
      officeExtraFiles = await Promise.all(Array.from(officeExtraFilesInput.files).map(f => uploadFileToServer(f, 'office')));
    } catch (err) {
      return alert(`⛔ Tải tệp đính kèm thất bại: ${err.message}`);
    }
  }

  const officePayload = {
    code: code,
    subType: activeOfficeSubTab,
    dept: dept,
    title: title,
    qty: qty,
    amount: amount,
    supplier: supplier,
    usageTime: usageTime,
    items: items,
    reason: reason,
    techType: techType || undefined,
    techAssignedTo: techAssignedTo || undefined,
    extraFiles: officeExtraFiles,
    customData: customData,
    createdAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
    status: 'PENDING',
    currentStep: 1,
    history: []
  };
  // "Nhóm Phê Duyệt Cuối" (10/2026) — moduleKey khớp đúng sub-tab đang mở (MUA_BAN -> OFFICE_BUY,
  // SUA_CHUA -> OFFICE_FIX, mỗi bên 1 bộ nhóm/cấp độc lập).
  const extraApprovalModuleKey = activeOfficeSubTab === 'SUA_CHUA' ? 'OFFICE_FIX' : 'OFFICE_BUY';
  const extraApproval = readSelectedExtraApprovalLayers(extraApprovalModuleKey);
  if (extraApproval.approvalLevel !== null) {
    officePayload.approvalLevel = extraApproval.approvalLevel;
    officePayload.selectedExtraApprovalLayerKeys = extraApproval.selectedLayerKeys;
    officePayload.selectedExtraApprovalLayerMembers = extraApproval.selectedLayerMembers;
  }

  let newOff;
  try {
    const result = await callCreateAction('officeReqs', officePayload);
    newOff = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.officeReqs.unshift(newOff);
  logSystemAction('OFFICE', 'CREATE_OFFICE_REQ', `Tạo đề xuất văn phòng [${code} - ${title}]`, 'SUCCESS', code);

  const newOffWfMap = getOfficeWorkflowMap(activeOfficeSubTab);
  const newOffApprovers = resolveEffectiveStepApprovers(newOffWfMap[dept], 1);
  if (newOffApprovers.length) {
    notifyUsersByEmail('OFFICE', 'NOTIFY_APPROVAL_NEEDED', code, newOffApprovers,
      `[VPDT] Đề xuất văn phòng ${code} cần bạn phê duyệt`,
      buildApprovalNeededEmailBody({
        ticketType: 'Đề Xuất Văn Phòng', ticketNumber: code, summary: title,
        creatorName: currentUser.name, creatorDept: newOff.dept, createdAt: newOff.createdAt,
        stepName: 'Bước 1'
      }));
  }

  alert('✅ Đã gửi đề xuất văn phòng thành công!');
  resetOfficeReqForm();
  closeOfficeForm(); // về Danh Sách để thấy hồ sơ vừa lưu
  renderOfficeReqs();
}

// Xem trước quy trình duyệt đề xuất văn phòng — 1 form dùng chung cho 2 phân hệ Mua Sắm/Sửa Chữa, mỗi
// phân hệ 1 map quy trình RIÊNG: tra qua getOfficeWorkflowMap(activeOfficeSubTab) (core.js) đúng như
// submitOfficeReq() phía trên, không tự branch lại 2 dbKey ở đây.
function previewOfficeWorkflow() {
  if (activeOfficeSubTab !== 'MUA_BAN' && activeOfficeSubTab !== 'SUA_CHUA') {
    return alert('Vui lòng chọn đúng phân hệ "Mua Sắm"/"Sửa Chữa" trước khi xem quy trình!');
  }
  const dept = document.getElementById('offDept').value;
  if (!dept) return alert('Vui lòng chọn Phòng Ban Trình trước khi xem quy trình!');
  const subLabel = activeOfficeSubTab === 'MUA_BAN' ? 'Mua Sắm VP' : 'Sửa Chữa VP';
  // "Nhóm Phê Duyệt Cuối" (10/2026) — moduleKey khớp đúng subType (MUA_BAN -> OFFICE_BUY, SUA_CHUA ->
  // OFFICE_FIX, cùng mapping OFFICE_SUBTYPE_TO_PERM_FLAG ở lib/createValidation.js).
  const extraModuleKey = activeOfficeSubTab === 'MUA_BAN' ? 'OFFICE_BUY' : 'OFFICE_FIX';
  const wfConfig = appendExtraApprovalLayersForPreview((getOfficeWorkflowMap(activeOfficeSubTab) || {})[dept], extraModuleKey);
  openGenericWorkflowPreviewModal(
    `🔍 Xem Trước Quy Trình Phê Duyệt ${subLabel}`,
    `Phòng ban: ${dept}`,
    wfConfig,
    `Phòng ban "${dept}" chưa được cấu hình quy trình phê duyệt ${subLabel}.`
  );
}

// resetOfficeReqForm() — nút "↺ Làm Mới" (data-op="confirmAndResetForm" data-arg1="resetOfficeReqForm",
// xem core.js) VÀ luồng gửi đề xuất thành công ở trên (trước đây các dòng reset viết thẳng tại chỗ gọi,
// factor ra đây tránh 2 nơi lệch nhau). form.reset() gốc không tự sinh lại mã lẫn không tự trắng bảng
// "Danh Sách Hạng Mục Đề Nghị Mua Sắm" (mảng JS officeItems, không phải input thường) — CHỈ áp dụng khi
// đang ở phân hệ Mua Sắm (activeOfficeSubTab === 'MUA_BAN', đúng điều kiện isMuaSam ở submitOfficeReq()
// phía trên): collapse về lại ĐÚNG 1 dòng trống (officeItems = []; addOfficeItemRow();), không phải 0
// dòng — khớp NGUYÊN VẸN hành vi cũ mỗi lần gửi thành công.
function resetOfficeReqForm() {
  const formEl = document.getElementById('officeForm');
  if (formEl) formEl.reset();
  document.getElementById('offCode').value = generateOfficeCode();
  // Tệp Đính Kèm Đề Xuất — form.reset() không tự bắn 'change' nên chip cũ vẫn hiện sai nếu không gọi
  // tường minh (cùng lý do clearMultiFileInput() ở mọi resetXxxForm() khác).
  clearMultiFileInput('officeExtraFiles', 'officeExtraFilesChip');
  if (activeOfficeSubTab === 'MUA_BAN') {
    officeItems = [];
    addOfficeItemRow();
  } else if (activeOfficeSubTab === 'SUA_CHUA') {
    // Kỹ Thuật Xác Nhận (11/2026) — formEl.reset() ở trên đã đưa #offTechType/#offTechAssignedTo về
    // rỗng, chỉ cần repopulate lại danh sách gợi ý theo loại rỗng (onOfficeTechTypeChange() tự xoá
    // sạch, khớp hành vi "chưa chọn gì" ngay sau khi Làm Mới).
    onOfficeTechTypeChange();
  }
  // LỖI ĐÃ VÁ (10/2026, phản hồi người dùng — "Cấp Phê Duyệt Cuối Cùng" đổi nhưng "Phê Duyệt Thêm" không
  // theo kịp): formEl.reset() ở trên đưa <select id="extraApprovalLevel_OFFICE_BUY/FIX"> về lại option
  // đầu tiên nhưng KHÔNG bắn sự kiện 'change', nên khối checkbox "Phê Duyệt Thêm" không tự vẽ lại theo —
  // gọi lại renderExtraApprovalMount() (đúng moduleKey khớp sub-tab đang mở, mirror lời gọi gốc ở
  // setOfficeSubTab()) để đồng bộ lại cả 2 khối.
  renderExtraApprovalMount(activeOfficeSubTab === 'SUA_CHUA' ? 'OFFICE_FIX' : 'OFFICE_BUY', 'extraApprovalMount_OFFICE');
}

// Kỹ Thuật Xác Nhận (11/2026, CHỈ Sửa Chữa VP) — lọc danh sách người có đúng quyền
// officeFixTechIT/officeFixTechMechanical theo loại đang chọn ở #offTechType, mirror ĐÚNG pattern sdd
// của tài xế xe (carAssignedDriver, module-bienbanhop.js): sddSetOptions() nạp "Tên — Phòng (username)",
// resolveOfficeTechAssignedToInput() tách username ngược lại từ chuỗi người dùng gõ/chọn.
function onOfficeTechTypeChange() {
  const techType = document.getElementById('offTechType')?.value || '';
  const permKey = techType === 'IT' ? 'officeFixTechIT' : (techType === 'MECHANICAL' ? 'officeFixTechMechanical' : null);
  // LỖI ĐÃ VÁ (11/2026, người dùng báo "đã gán quyền IT/Kỹ Thuật nhưng đăng nhập không tìm ra người
  // nào, mọi cấp HO/Siêu Thị đều vậy"): KHÔNG phải lỗi phạm vi HO/Siêu Thị (Sửa Chữa vốn mở cho cả 2) —
  // server chỉ trả perms ĐẦY ĐỦ cho admin + chính người gọi (sanitizeUsersPermsForViewer(),
  // lib/recordViewScope.js), nên lọc trực tiếp u.perms?.[permKey] của người KHÁC luôn ra rỗng với bất kỳ
  // ai không phải admin. Đổi sang đọc DB.moduleApproverUsernames[permKey] (danh sách username AN TOÀN
  // tính sẵn ở server, mirror đúng pattern canBeApprover/meetingApprove..., xem APPROVER_FLAG_KEYS ở
  // lib/recordViewScope.js) rồi mới tra DB.users theo username để lấy tên/phòng hiển thị.
  const approverUsernames = new Set(permKey ? (DB.moduleApproverUsernames?.[permKey] || []) : []);
  let list = permKey ? (DB.users || []).filter(u => u.active !== false && approverUsernames.has(u.username)) : [];
  // LỖI ĐÃ VÁ (đợt audit v25.51→v25.63, mức Trung bình): loại bớt người ĐANG là approver bước 1
  // (Trưởng Phòng duyệt) của đúng phòng ban hồ sơ — tránh 1 người tự duyệt cả 2 bước của cùng hồ sơ
  // (server vẫn là lớp chặn thật, đây chỉ là gợi ý đúng ngay từ UI, mirror resolveEffectiveStepApprovers()).
  const dept = document.getElementById('offDept')?.value || '';
  const wfConfig = DB.officeFixDeptWorkflows?.[dept];
  if (wfConfig) {
    const step1Approvers = resolveEffectiveStepApprovers(wfConfig, 1);
    list = list.filter(u => !step1Approvers.includes(u.username));
  }
  sddSetOptions('officeFixTechDatalist', list.map(u => `${u.name} — ${u.dept || 'Chưa rõ phòng'} (${u.username})`));
  // Đổi loại thì xoá lựa chọn cũ — tránh gửi nhầm người KHÔNG thuộc đúng loại vừa đổi sang.
  const inputEl = document.getElementById('offTechAssignedTo');
  const hiddenEl = document.getElementById('offTechAssignedToUsername');
  if (inputEl) inputEl.value = '';
  if (hiddenEl) hiddenEl.value = '';
}
function resolveOfficeTechAssignedToInput(rawValue) {
  const m = String(rawValue || '').match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('offTechAssignedToUsername').value = m ? m[2].trim() : '';
}

function onOfficeFilterChange() {
  resetListPage('office');
  renderOfficeReqs();
}
function resetOfficeFilters() {
  document.getElementById('filterDeptOffice').value = '';
  document.getElementById('filterStatusOffice').value = '';
  document.getElementById('filterFromDateOffice').value = '';
  document.getElementById('filterToDateOffice').value = '';
  document.getElementById('filterKeywordOffice').value = '';
  resetListPage('office');
  renderOfficeReqs();
}

function filterOfficeByCard(status) {
  applyDashboardCardFilter({ filterStatusOffice: status }, 'office', renderOfficeReqs);
}

function renderOfficeReqs() {
  const tbody = document.getElementById('officeTableBody');
  if (!tbody) return;

  const deptFilter = document.getElementById('filterDeptOffice')?.value || '';
  const statusFilter = document.getElementById('filterStatusOffice')?.value || '';
  const fromDate = document.getElementById('filterFromDateOffice')?.value || '';
  const toDate = document.getElementById('filterToDateOffice')?.value || '';
  const keyword = (document.getElementById('filterKeywordOffice')?.value || '').trim();

  // LÀM GỌN (10/2026, "Việc D" mở rộng sang Văn Phòng Mua/Sửa): bỏ hẳn bộ lọc lại phía CLIENT dùng
  // officeView — DB.officeReqs ĐÃ được SERVER lọc đúng theo canViewOfficeReq() (lib/recordViewScope.js,
  // nay đọc deptViewScopeConfig['office'] thay cho officeView) trước khi gửi về, chỉ còn cần lọc đúng
  // subType đang xem (KHÔNG liên quan phân quyền — mỗi sub-tab chỉ hiện đúng loại Mua Bán/Sửa Chữa).
  const canViewOfficeReq = o => o.subType === activeOfficeSubTab;

  const scopedOfficeReqs = DB.officeReqs.filter(canViewOfficeReq);
  const officeDashCards = [
    { key: '', label: 'Tổng Đề Xuất', count: scopedOfficeReqs.length, colorClass: 'border-l-blue-500' },
    { key: 'PENDING', label: 'Đang Chờ Duyệt', count: scopedOfficeReqs.filter(o => o.status === 'PENDING').length, colorClass: 'border-l-yellow-500' },
    { key: 'APPROVED', label: 'Đã Phê Duyệt', count: scopedOfficeReqs.filter(o => o.status === 'APPROVED').length, colorClass: 'border-l-green-500' },
    { key: 'REJECTED', label: 'Bị Từ Chối', count: scopedOfficeReqs.filter(o => o.status === 'REJECTED').length, colorClass: 'border-l-red-500' },
    { key: 'CANCELLED', label: 'Đã Hủy', count: scopedOfficeReqs.filter(o => o.status === 'CANCELLED').length, colorClass: 'border-l-slate-500' }
  ];
  document.getElementById('officeDashboardCards').innerHTML = buildDashboardCardsHTML(officeDashCards, statusFilter, 'filterOfficeByCard');

  const list = DB.officeReqs.filter(o => {
    if (!canViewOfficeReq(o)) return false;

    if (deptFilter && o.dept !== deptFilter) return false;
    if (statusFilter && o.status !== statusFilter) return false;
    if (!isInDateRange(o.createdAt, fromDate, toDate)) return false;
    if (!matchesKeywordFields([o.code, o.title, o.creatorName, o.creator, o.dept, o.reason, o.supplier, ...customDataSearchValues(o.customData)], keyword)) return false;

    return true;
  });

  document.getElementById('paginationContainer_office').innerHTML = buildPaginationBoxHTML('office', 'renderOfficeReqs');
  const pageList = paginateList('office', sortByCreatedAtDesc(list), 'renderOfficeReqs', 'đề xuất');

  if (pageList.length === 0) {
    // LỖI ĐÃ VÁ (đợt rà soát v25.1→v25.70): header thật (officeSection.html) có 9 cột LUÔN hiện (không
    // cột nào ẩn/điều kiện), trước đây dùng colspan=8 khiến dòng "Không có đề xuất..." không căn giữa
    // hết chiều ngang bảng.
    tbody.innerHTML = `<tr><td colspan="9" class="text-center p-6 text-gray-500 italic">Không có đề xuất nào phù hợp.</td></tr>`;
    moduleRefreshLastUpdatedLabel('officeReqsLastUpdated');
    return;
  }

  tbody.innerHTML = pageList.map(o => {
    const wfConfig = resolveOfficeWorkflowConfigForItemClient(o);
    const wf = { steps: wfConfig.steps || [{ name: 'Sếp duyệt' }] };

    const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, o.currentStep);
    const canApprove = (o.status === 'PENDING') && canApproveStep(currentUser, currentStepApprovers, o.history, o.currentStep);

    // "bước đã làm/tổng bước" (11/2026, yêu cầu người dùng) — xem chú thích đầy đủ tại
    // getWorkflowStepProgress()/workflowStepProgressText() (core.js).
    const stepRatioText = workflowStepProgressText(wfConfig, o.currentStep, o.status);
    let statusBadge = '';
    if (o.status === 'APPROVED') statusBadge = `<span class="badge-success">✅ Đã phê duyệt${stepRatioText ? ` (${stepRatioText})` : ''}</span>`;
    else if (o.status === 'REJECTED') statusBadge = `<span class="badge-danger">❌ Từ chối${stepRatioText ? ` (bước ${stepRatioText})` : ''}</span>`;
    else if (o.status === 'DRAFT') statusBadge = `<span class="badge-warning">✏️ Cần bổ sung — chờ sửa lại</span>`;
    else if (o.status === 'CANCELLED') statusBadge = `<span class="badge-danger">🚫 Đã hủy</span>`;
    else statusBadge = `<span class="badge-info">⏳ Bước ${stepRatioText}${escapeHtml(getStepApprovalProgressText(currentStepApprovers, o.history, o.currentStep, wfConfig?.steps?.[o.currentStep - 1]?.anyApprover))}</span>`;

    const canDL = o.status === 'APPROVED' && canDownloadFile(currentUser, 'office', o.dept, o.creator);
    const paymentCell = o.status === 'APPROVED'
      ? `<span class="px-2 py-0.5 rounded font-bold text-xs ${CONTRACT_PAYMENT_BADGE_CLS[o.paymentStatus] || ''}">${CONTRACT_PAYMENT_LABELS[o.paymentStatus] || '-'}</span>${o.signedFileUrl ? '<div class="text-[10px] text-gray-500 mt-0.5">📎 Đã có tài liệu ký</div>' : ''}`
      : '<span class="text-gray-300">—</span>';

    return `
      <tr class="hover:bg-gray-50 border-b">
        <td class="border p-2 font-mono font-bold text-teal-800">${escapeHtml(o.code)}</td>
        <td class="border p-2 font-bold">${escapeHtml(o.subType)}</td>
        <td class="border p-2">${escapeHtml(o.dept)}<br><span class="text-xs text-gray-500">${escapeHtml(o.creatorName)}</span></td>
        <td class="border p-2">
          <div class="font-bold text-gray-800">${escapeHtml(o.title)}</div>
          <div class="text-xs text-gray-500">${Array.isArray(o.items) ? `${o.items.length} hạng mục` : `Số lượng: ${escapeHtml(o.qty)}`}</div>
        </td>
        <td class="border p-2">
          <div class="font-bold text-rose-600">${(o.amount || 0).toLocaleString('vi-VN')} VNĐ</div>
          <div class="text-xs text-gray-500">${Array.isArray(o.items) ? '' : `NCC: ${escapeHtml(o.supplier || 'N/A')}`}</div>
        </td>
        <td class="border p-2">${statusBadge}</td>
        <td class="border p-2">${paymentCell}</td>
        <td class="border p-2 text-center whitespace-nowrap text-gray-500">${o.createdAt ? escapeHtml(o.createdAt) : (o.id ? escapeHtml(new Date(o.id).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })) : '')}</td>
        <td class="border p-2 text-center space-x-1">
          ${(() => {
            const primaryBtnHTML = canApprove
              ? `<button data-op="runOfficeAction" data-arg0="${o.id}" data-arg1="process" class="px-2.5 py-1 bg-emerald-600 text-white rounded text-xs hover:opacity-90 font-bold">✍️ Xử lý / Duyệt</button>`
              : `<button data-op="runOfficeAction" data-arg0="${o.id}" data-arg1="process" class="px-2.5 py-1 bg-gray-600 text-white rounded text-xs hover:opacity-90 font-bold">👁️ Xem chi tiết</button>`;
            const secondaryOptions = [];
            if (o.status === 'APPROVED') {
              secondaryOptions.push({ value: 'viewSlip', label: '👁️ Xem Phiếu' });
              if (canDL) secondaryOptions.push({ value: 'downloadSlip', label: '⬇️ Tải' });
              if (o.signedFileUrl && canDL) secondaryOptions.push({ value: 'viewSigned', label: '👁️ Xem Tài Liệu Ký' });
              if (canManageOfficePaymentClient(currentUser, o)) {
                // Khớp uploadOfficeSignedFile() ở server: vẫn cho tải lại/sửa Tài liệu ký TRƯỚC KHI
                // chuyển sang thanh toán (paymentStatus vẫn CHUA_THANH_TOAN), kể cả khi đã có tệp —
                // trước đây nút "Tải Tài Liệu Ký" biến mất vĩnh viễn ngay sau lần tải đầu tiên, không
                // còn cách nào sửa khi lỡ chọn nhầm tệp. v15.8: paymentStatus giờ chỉ đổi CHO_THANH_TOAN
                // SAU KHI đề nghị thanh toán duyệt xong (không còn ngay lúc tạo NHÁP) — thêm điều kiện
                // hasActivePaymentRequestForSourceClient() (core.js) để vẫn ẩn đúng 2 nút này trong lúc
                // đề nghị đang DRAFT/PENDING/NEED_INFO (paymentStatus lúc đó vẫn còn CHUA_THANH_TOAN).
                const hasActivePr = hasActivePaymentRequestForSourceClient(o.subType, o.id);
                if (!o.signedFileUrl || (o.paymentStatus === 'CHUA_THANH_TOAN' && !hasActivePr)) secondaryOptions.push({ value: 'uploadSigned', label: '📤 Tải Tài Liệu Ký' });
                if (o.signedFileUrl && o.paymentStatus === 'CHUA_THANH_TOAN' && !hasActivePr) secondaryOptions.push({ value: 'startPayment', label: '💰 Chuyển Sang Thanh Toán' });
              }
            }
            // "Sửa & Gửi Lại" — chỉ chính người tạo, chỉ khi đang cần bổ sung (NHÁP do
            // confirmProcessOfficeReq('REQUEST_CHANGES'), xem openBosungEditModal()).
            if (o.status === 'DRAFT' && o.creator === currentUser.username) {
              secondaryOptions.push({ value: 'editDraft', label: '✏️ Sửa & Gửi Lại' });
            }
            // "Hủy đề xuất" — chỉ khi ĐANG chờ duyệt bước 1 (chưa ai duyệt gì), người tạo hoặc admin —
            // mirror canCancelCarRegClient() ở module-dangkyxe.js, xem canCancelOfficeReq() ở server.
            if (o.status === 'PENDING' && (o.currentStep || 1) <= 1 && (currentUser.perms?.admin || o.creator === currentUser.username)) {
              secondaryOptions.push({ value: 'cancelReq', label: '🚫 Hủy Đề Xuất' });
            }
            if (currentUser.perms?.admin) secondaryOptions.push({ value: 'delete', label: '🗑️ Xóa' });
            return buildActionCell(o.id, primaryBtnHTML, secondaryOptions, 'runOfficeAction');
          })()}
        </td>
      </tr>
    `;
  }).join('');
  // "🔄 Làm Mới" (11/2026) — cập nhật mốc "Cập nhật lúc..." ở MỌI lượt renderOfficeReqs() (cả đổi bộ
  // lọc/đổi sub-tab Mua Bán-Sửa Chữa lẫn bấm nút refresh thật), cùng khuôn
  // updateApprovalHubLastUpdatedLabel() (core-approvalhub.js).
  moduleRefreshLastUpdatedLabel('officeReqsLastUpdated');
}

// "🔄 Làm Mới" TAY cho màn Mua Hàng/Sửa Chữa (11/2026, "Việc D") — bấm vào CHỈ làm mới đúng dữ liệu/giao
// diện màn này (phủ CẢ 2 sub-tab Mua Bán/Sửa Chữa, dùng chung 1 hàm render), không điều hướng/không ảnh
// hưởng màn khác. DB.officeReqs thuộc payload chính GET /api/data nên KHÔNG truyền opts.lazyGroup.
async function refreshOfficeReqs() {
  await refreshModuleScreen(document.getElementById('officeReqsRefreshBtn'), renderOfficeReqs);
  moduleRefreshLastUpdatedLabel('officeReqsLastUpdated');
}

// Hàm điều phối cho khối "Thao Tác" của Phê duyệt Văn phòng (xem buildActionCell()).
function runOfficeAction(id, action) {
  switch (action) {
    case 'process': openOfficeProcessModal(id); break;
    case 'viewSlip': viewOfficeApprovalSlip(id); break;
    case 'downloadSlip': downloadOfficeApprovalSlip(id); break;
    case 'editDraft': openBosungEditModal('officeReqs', id); break;
    case 'uploadSigned': openSignedUploadModal('officeReqs', id); break;
    case 'viewSigned': viewOfficeSignedFile(id); break;
    case 'startPayment': startOfficePaymentAction(id); break;
    case 'cancelReq': openCancelOfficeReqModal(id); break;
    case 'delete': deleteOfficeReqAction(id); break;
  }
}

// "Hủy đề xuất" (PENDING bước 1) — mirror ĐÚNG openCancelCarRegModal() ở module-dangkyxe.js. reason
// KHÔNG bắt buộc, cùng khuôn Đăng Ký Xe/Phòng Họp.
function openCancelOfficeReqModal(id) {
  const o = DB.officeReqs.find(x => x.id === id);
  if (!o) return;
  const reason = prompt('Lý do hủy đề xuất (không bắt buộc):', '');
  if (reason === null) return;
  showConfirmModal({
    title: '🚫 Xác Nhận Hủy Đề Xuất',
    bodyHTML: `<p>Hủy đề xuất <b>${escapeHtml(o.code)}</b> — <i>${escapeHtml(o.title)}</i>?</p>${reason.trim() ? `<p class="mt-2 italic text-gray-600">Lý do: "${escapeHtml(reason.trim())}"</p>` : ''}<p class="mt-2 text-red-600 font-semibold">Đề xuất đã hủy không thể phục hồi lại.</p>`,
    confirmLabel: 'Hủy Đề Xuất',
    onConfirm: async () => {
      let result;
      try {
        result = await callRecordAction('officeReqs', id, 'cancel', { reason: reason.trim() });
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.officeReqs.findIndex(x => x.id === id);
      if (idx !== -1) DB.officeReqs[idx] = result.item;
      logSystemAction('OFFICE', 'CANCEL_OFFICE_REQ', `Hủy đề xuất văn phòng [${result.item.code}]`, 'SUCCESS', result.item.code);
      alert('✅ Đã hủy đề xuất!');
      renderOfficeReqs();
      refreshApprovalSurfaces();
    }
  });
}

function deleteOfficeReqAction(id) {
  const o = DB.officeReqs.find(x => x.id === id);
  if (!o) return;
  deleteRecordAdminOnly('officeReqs', id, `đề xuất ${o.code}`, () => {
    DB.officeReqs = DB.officeReqs.filter(x => x.id !== id);
    logSystemAction('OFFICE', 'DELETE_OFFICE_REQ', `Xóa đề xuất văn phòng [${o.code} - ${o.title}]`, 'SUCCESS', o.code);
    renderOfficeReqs();
  });
}

function openOfficeProcessModal(officeId) {
  currentProcessingOfficeId = officeId;
  const o = DB.officeReqs.find(item => item.id === officeId);
  if (!o) return;

  const wfConfig = resolveOfficeWorkflowConfigForItemClient(o);
  const wf = { steps: wfConfig.steps || [{ name: 'Sếp duyệt' }] };

  document.getElementById('officeModalTitle').innerText = `🏢 Xử Lý Đề Xuất Văn Phòng: ${o.title} (${o.code})`;
  document.getElementById('officeModalSub').innerText = `Phân hệ: ${o.subType} | Phòng ban: ${o.dept} | Người tạo: ${o.creatorName}`;

  let detailsHTML = `
    <div class="grid grid-cols-2 gap-2 text-xs">
      <div><b>Ngày tạo:</b> ${escapeHtml(o.createdAt)}</div>
      ${Array.isArray(o.items)
        ? `<div><b>Thời gian cần sử dụng:</b> ${escapeHtml(o.usageTime || 'N/A')}</div>`
        : `<div><b>Số lượng:</b> ${escapeHtml(o.qty)}</div>`}
      <div><b>Giá trị dự kiến:</b> ${o.amount.toLocaleString('vi-VN')} VNĐ</div>
      ${Array.isArray(o.items) ? '' : `<div><b>Nhà cung cấp:</b> ${escapeHtml(o.supplier || 'N/A')}</div>`}
      <div class="col-span-2"><b>Lý do / Diễn giải:</b> <p class="bg-white p-2 rounded border mt-1">${escapeHtml(o.reason)}</p></div>
    </div>
  `;

  if (Array.isArray(o.items)) {
    detailsHTML += `
      <div class="border-t pt-2 mt-2">
        <div class="font-semibold mb-1">Danh sách hạng mục (theo Mẫu BM-TS01):</div>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse border text-xs bg-white">
            <thead><tr class="bg-gray-100 text-left">
              <th class="border p-1">STT</th><th class="border p-1">Tên tài sản</th><th class="border p-1">Model</th>
              <th class="border p-1">ĐVT</th><th class="border p-1">SL</th><th class="border p-1">Đơn giá</th>
              <th class="border p-1">Thành tiền</th><th class="border p-1">Ghi chú</th>
            </tr></thead>
            <tbody>
              ${o.items.map((it, idx) => `
                <tr>
                  <td class="border p-1 text-center">${idx + 1}</td>
                  <td class="border p-1">${escapeHtml(it.name)}</td>
                  <td class="border p-1">${escapeHtml(it.model || '')}</td>
                  <td class="border p-1">${escapeHtml(it.unit || '')}</td>
                  <td class="border p-1 text-right">${it.qty}</td>
                  <td class="border p-1 text-right">${(it.unitPrice || 0).toLocaleString('vi-VN')}</td>
                  <td class="border p-1 text-right font-semibold">${(it.amount || 0).toLocaleString('vi-VN')}</td>
                  <td class="border p-1">${escapeHtml(it.note || '')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (o.customData && Object.keys(o.customData).length > 0) {
    detailsHTML += `<div class="border-t pt-2 mt-2 font-semibold">Trường dữ liệu mở rộng:</div><div class="grid grid-cols-2 gap-2 text-xs">`;
    for (let key in o.customData) {
      detailsHTML += `<div><b>${escapeHtml(key)}:</b> ${escapeHtml(o.customData[key])}</div>`;
    }
    detailsHTML += `</div>`;
  }

  // Tệp Đính Kèm Đề Xuất (o.extraFiles[], TUỲ CHỌN lúc tạo) — mirror ĐÚNG khối sub.extraFiles ở
  // openProcessSubmissionModal() (module-vanbantrinh.js): mỗi tệp 1 dòng Xem/Tải, canDL gác theo đúng
  // quyền canDownloadFile('office', ...) đã tính ở trên (biến canDL khai báo ngay dưới đây).
  const canDL = canDownloadFile(currentUser, 'office', o.dept, o.creator);
  if (o.extraFiles && o.extraFiles.length > 0) {
    const extraRows = o.extraFiles.map((ef, idx) => `
      <div class="flex items-center justify-between gap-2 ${idx > 0 ? 'border-t pt-1.5 mt-1.5' : ''}">
        <span class="truncate">📎 ${escapeHtml(ef.fileName || '')}</span>
        <div class="flex gap-1 shrink-0">
          <button type="button" data-op="viewOfficeExtraFile" data-arg0="${o.id}" data-arg1="${idx}" class="px-2 py-1 bg-blue-600 text-white rounded text-[11px] font-bold hover:bg-blue-700">👁️ Xem</button>
          ${canDL
            ? `<a href="${attachmentDownloadUrl(ef.fileUrl, null, ef.fileName || `${o.code}-${idx + 1}`, o.code)}" download="${escapeHtml(ef.fileName || `${o.code}-${idx + 1}`)}" class="px-2 py-1 bg-slate-600 text-white rounded text-[11px] font-bold hover:bg-slate-700">⬇️ Tải</a>`
            : `<span class="text-[11px] text-gray-400 italic">Không có quyền tải tệp</span>`}
        </div>
      </div>
    `).join('');
    detailsHTML += `
      <div class="border-t pt-2 mt-2">
        <div class="font-semibold mb-1">📎 Tệp Đính Kèm Đề Xuất:</div>
        <div class="space-y-1 text-xs">${extraRows}</div>
      </div>
    `;
  }

  document.getElementById('officeModalDetails').innerHTML = detailsHTML;
  document.getElementById('txtOfficeComment').value = '';

  // Kỹ Thuật Xác Nhận (11/2026, CHỈ Sửa Chữa VP, có techAssignedTo — item cũ trước tính năng này không
  // có field này, giữ nguyên hành vi cũ) — 3 trạng thái: (1) đã xác nhận xong (techCondition đã lưu) ->
  // khối ĐỌC CHỈ hiển thị cho MỌI người xem được hồ sơ; (2) đang đúng lượt người được chọn xử lý -> khối
  // FORM NHẬP; (3) còn lại (chưa tới lượt/không phải người được chọn) -> dòng thông tin "đang chờ".
  currentOfficeTechStepIsMine = false;
  const techWrap = document.getElementById('officeTechAssessmentWrap');
  if (techWrap) {
    if (o.subType === 'SUA_CHUA' && o.techAssignedTo) {
      const techTypeLabel = o.techType === 'IT' ? '💻 IT' : '🔧 Máy Móc/Thiết Bị';
      const isTechStepNow = !!(wfConfig.steps && wfConfig.steps[o.currentStep - 1] && wfConfig.steps[o.currentStep - 1].isTechStep);
      if (o.techCondition) {
        techWrap.innerHTML = `
          <div class="border rounded p-3 bg-sky-50 space-y-1.5 text-xs">
            <div class="font-bold text-sky-800">🔧 Kỹ Thuật Xác Nhận — ${escapeHtml(o.techAssignedToName)} (${techTypeLabel})</div>
            <div><b>Hiện Trạng:</b> ${escapeHtml(o.techCondition)}</div>
            <div><b>Mức Độ Hư Hỏng:</b> ${escapeHtml(OFFICE_TECH_SEVERITY_LABELS[o.techSeverityLevel] || o.techSeverityLevel || '')}</div>
            <div><b>Phương Án Đề Xuất:</b> ${escapeHtml(o.techProposedPlan || '')}</div>
            <div><b>Chi Phí Dự Kiến:</b> ${(o.techEstimatedCost || 0).toLocaleString('vi-VN')} VNĐ</div>
            ${Array.isArray(o.techAssessmentFileUrls) && o.techAssessmentFileUrls.length ? `<div><b>Ảnh/Tài Liệu Hiện Trường:</b> ${o.techAssessmentFileUrls.map((u, i) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener" class="text-blue-600 underline mr-2">Tệp ${i + 1}</a>`).join('')}</div>` : ''}
          </div>`;
      } else if (isTechStepNow && o.techAssignedTo === currentUser.username && o.status === 'PENDING') {
        currentOfficeTechStepIsMine = true;
        techWrap.innerHTML = `
          <div class="border rounded p-3 bg-amber-50 space-y-2 text-xs">
            <div class="font-bold text-amber-800">🔧 Kỹ Thuật Xác Nhận (${techTypeLabel}) — điền trước khi bấm "Xác Nhận"</div>
            <div><label class="block font-semibold mb-0.5">Hiện Trạng / Kết Quả Kiểm Tra <span class="text-red-500">*</span></label>
              <textarea id="offTechCondition" rows="2" class="w-full border rounded p-1.5"></textarea></div>
            <div class="grid grid-cols-2 gap-2">
              <div><label class="block font-semibold mb-0.5">Mức Độ Hư Hỏng <span class="text-red-500">*</span></label>
                <select id="offTechSeverityLevel" class="w-full border rounded p-1.5">
                  <option value="">-- Chọn --</option>
                  <option value="LOW">🟢 Nhẹ</option>
                  <option value="MEDIUM">🟠 Trung bình</option>
                  <option value="HIGH">🔴 Nặng</option>
                </select></div>
              <div><label class="block font-semibold mb-0.5">Chi Phí Dự Kiến (VNĐ) <span class="text-red-500">*</span></label>
                <input id="offTechEstimatedCost" type="text" inputmode="numeric" class="w-full border rounded p-1.5 money-input"></div>
            </div>
            <div><label class="block font-semibold mb-0.5">Phương Án Đề Xuất <span class="text-red-500">*</span></label>
              <textarea id="offTechProposedPlan" rows="2" class="w-full border rounded p-1.5"></textarea></div>
            <div><label class="block font-semibold mb-0.5">Ảnh/Tài Liệu Hiện Trường (tối đa 5 tệp)</label>
              <input id="officeTechAssessmentFilesInput" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf" data-op-change="onMultiFileChosen" data-arg-el="0" data-arg1="officeTechAssessmentFilesChip" class="w-full border p-1.5 rounded bg-white">
              <div id="officeTechAssessmentFilesChip" class="mt-1 flex flex-wrap gap-1"></div></div>
          </div>`;
      } else {
        techWrap.innerHTML = `<div class="border rounded p-2 bg-gray-50 text-xs italic text-gray-600">⏳ Đang chờ Kỹ Thuật Xác Nhận bởi <b>${escapeHtml(o.techAssignedToName)}</b> (${techTypeLabel}).</div>`;
      }
      techWrap.classList.remove('hidden');
    } else {
      techWrap.classList.add('hidden');
      techWrap.innerHTML = '';
    }
  }

  const historyHTML = (o.history || []).map(h => `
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
  const wfStepsStatusHTML = buildWorkflowStepsStatusHTML(wfConfig, o.history, o.currentStep, o.status);
  document.getElementById('officeModalHistory').innerHTML = wfStepsStatusHTML + (historyHTML || '<div class="text-gray-400 italic">Chưa có lịch sử xử lý.</div>');

  const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, o.currentStep);
  const canApprove = (o.status === 'PENDING') && canApproveStep(currentUser, currentStepApprovers, o.history, o.currentStep);

  const actionBtns = document.getElementById('officeModalActionBtns');
  if (canApprove) {
    const stepActionLabel = resolveStepActionLabel(wf, o.currentStep);
    actionBtns.innerHTML = `
      <button data-op="confirmProcessOfficeReq" data-arg0="REJECT" class="bg-red-600 text-white px-4 py-1.5 rounded font-bold hover:bg-red-700 text-xs">❌ Từ Chối</button>
      <button data-op="confirmProcessOfficeReq" data-arg0="REQUEST_CHANGES" class="bg-amber-500 text-white px-4 py-1.5 rounded font-bold hover:bg-amber-600 text-xs">🔄 Bổ Sung</button>
      <button data-op="confirmProcessOfficeReq" data-arg0="APPROVE" class="bg-green-600 text-white px-5 py-1.5 rounded font-bold hover:bg-green-700 text-xs">✅ ${escapeHtml(stepActionLabel)} & Chuyển Bước</button>
    `;
  } else {
    actionBtns.innerHTML = `<span class="text-gray-500 italic text-xs">Bạn chỉ có quyền xem thông tin đề xuất này.</span>`;
  }

  document.getElementById('officeProcessModal').classList.remove('hidden');
}

function closeOfficeProcessModal() {
  document.getElementById('officeProcessModal').classList.add('hidden');
  currentProcessingOfficeId = null;
}

function confirmProcessOfficeReq(actionType) {
  const comment = document.getElementById('txtOfficeComment').value.trim();
  if ((actionType === 'REJECT' || actionType === 'REQUEST_CHANGES') && !comment) {
    return alert(actionType === 'REJECT' ? 'Vui lòng nhập lý do từ chối vào ô Ý kiến chỉ đạo!' : 'Vui lòng nhập lý do cần bổ sung vào ô Ý kiến chỉ đạo!');
  }
  // Kỹ Thuật Xác Nhận (11/2026) — chặn SỚM ngay tại đây (trước khi mở hộp xác nhận) nếu đang ở đúng bước
  // kỹ thuật của chính mình mà chưa điền đủ 3 trường bắt buộc; server (lib/workflowEngine.js) validate
  // lại toàn bộ, đây chỉ là trải nghiệm tốt hơn.
  if (actionType === 'APPROVE' && currentOfficeTechStepIsMine) {
    const condition = document.getElementById('offTechCondition')?.value.trim();
    const severity = document.getElementById('offTechSeverityLevel')?.value;
    const plan = document.getElementById('offTechProposedPlan')?.value.trim();
    if (!condition || !severity || !plan) {
      return alert('Vui lòng điền đủ Hiện Trạng, Mức Độ Hư Hỏng và Phương Án Đề Xuất trước khi Xác Nhận!');
    }
  }
  const isApprove = actionType === 'APPROVE';
  const o = DB.officeReqs.find(item => item.id === currentProcessingOfficeId);
  const wfConfigForLabel = o ? resolveOfficeWorkflowConfigForItemClient(o) : {};
  const wfForLabel = { steps: wfConfigForLabel.steps || [] };
  const approveLabel = o ? resolveStepActionLabel(wfForLabel, o.currentStep) : 'Phê Duyệt';
  const titleMap = { APPROVE: `✅ Xác Nhận ${approveLabel}`, REJECT: '❌ Xác Nhận Từ Chối', REQUEST_CHANGES: '🔄 Xác Nhận Yêu Cầu Bổ Sung' };
  // APPROVAL_SIGN_SUFFIX (core.js) — gắn vào ĐÚNG nút bấm thật sự (labelMap.APPROVE), không gắn title/
  // actionTextMap (tránh lặp chữ "Ký Điện Tử" trong cùng 1 hộp thoại).
  const labelMap = { APPROVE: approveLabel + APPROVAL_SIGN_SUFFIX, REJECT: 'Từ Chối', REQUEST_CHANGES: 'Yêu Cầu Bổ Sung' };
  // escapeHtml(approveLabel) — actionLabel admin tự gõ, bodyHTML gán qua .innerHTML (showConfirmModal()).
  const actionTextMap = { APPROVE: `${escapeHtml(approveLabel.toLowerCase())} và chuyển bước`, REJECT: 'từ chối', REQUEST_CHANGES: 'yêu cầu bổ sung (đưa đề xuất về nháp để người tạo sửa lại)' };
  showConfirmModal({
    title: titleMap[actionType],
    bodyHTML: `<p>Bạn có chắc chắn muốn <b>${actionTextMap[actionType]}</b> đề xuất này?</p>${comment ? `<p class="mt-2 italic text-gray-600">Ý kiến: "${escapeHtml(comment)}"</p>` : ''}`,
    confirmLabel: labelMap[actionType],
    onConfirm: () => {
      if (isApprove) withApprovalAuth(() => processOfficeReq('APPROVE'));
      else processOfficeReq(actionType);
    }
  });
}

async function processOfficeReq(actionType) {
  if (!currentProcessingOfficeId) return;
  const o = DB.officeReqs.find(item => item.id === currentProcessingOfficeId);
  if (!o) return;

  const comment = document.getElementById('txtOfficeComment').value.trim();
  if ((actionType === 'REJECT' || actionType === 'REQUEST_CHANGES') && !comment) {
    return alert(actionType === 'REJECT' ? 'Vui lòng nhập lý do từ chối vào ô Ý kiến chỉ đạo!' : 'Vui lòng nhập lý do cần bổ sung vào ô Ý kiến chỉ đạo!');
  }

  // Kỹ Thuật Xác Nhận (11/2026) — thu thập + upload ảnh/tài liệu hiện trường NGAY TRƯỚC KHI gọi API
  // Duyệt (cùng pattern chosenCreateFiles ở module-thanhtoan.js submitPaymentRequest()): input file chỉ
  // giữ FileList cục bộ, upload thật xảy ra ở đây rồi mới gửi URL kèm theo action.
  let extraFields;
  if (actionType === 'APPROVE' && currentOfficeTechStepIsMine) {
    const filesInput = document.getElementById('officeTechAssessmentFilesInput');
    const chosenFiles = filesInput && filesInput.files ? Array.from(filesInput.files) : [];
    let techAssessmentFileUrls = [];
    if (chosenFiles.length) {
      try {
        const uploaded = await Promise.all(chosenFiles.map(f => uploadFileToServer(f, 'officeFixTechAssessment')));
        techAssessmentFileUrls = uploaded.map(u => u.fileUrl);
      } catch (err) {
        return alert(`⛔ Tải tệp lên thất bại: ${err.message}`);
      }
    }
    extraFields = {
      techCondition: document.getElementById('offTechCondition').value.trim(),
      techSeverityLevel: document.getElementById('offTechSeverityLevel').value,
      techProposedPlan: document.getElementById('offTechProposedPlan').value.trim(),
      techEstimatedCost: getMoneyValue(document.getElementById('offTechEstimatedCost')),
      techAssessmentFileUrls
    };
  }

  const actionUrlMap = { APPROVE: 'approve', REJECT: 'reject', REQUEST_CHANGES: 'request-changes' };
  let result;
  try {
    result = await callWorkflowAction('officeReqs', o.id, actionUrlMap[actionType], { comment, extraFields });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const updatedOffice = result.item;
  const transition = result.transition;
  const idx = DB.officeReqs.findIndex(item => item.id === o.id);
  if (idx !== -1) DB.officeReqs[idx] = updatedOffice;

  let msg = '✅ Đã cập nhật trạng thái đề xuất văn phòng!';

  if (transition.type === 'REQUEST_CHANGES') {
    notifyUsersByEmail('OFFICE', 'NOTIFY_REQUEST_CHANGES', updatedOffice.code, [updatedOffice.creator],
      `[VPDT] Đề xuất văn phòng ${updatedOffice.code} cần bổ sung/chỉnh sửa`,
      `Đề xuất "${updatedOffice.title}" (${updatedOffice.code}) của bạn cần được sửa lại. Vui lòng vào mục Văn Phòng Tổng Hợp để sửa và gửi lại.`,
      comment);
    msg = '✅ Đã yêu cầu bổ sung — hồ sơ đã chuyển về NHÁP để người tạo sửa lại!';
  } else if (transition.type === 'REJECTED') {
    notifyUsersByEmail('OFFICE', 'NOTIFY_REJECTED', updatedOffice.code, [updatedOffice.creator],
      `[VPDT] Đề xuất văn phòng ${updatedOffice.code} bị từ chối`,
      `Đề xuất "${updatedOffice.title}" (${updatedOffice.code}) của bạn đã bị từ chối.`,
      comment);
  } else if (transition.type === 'ADVANCED') {
    msg = getStepAdvanceMessage(transition.stepApprovers);
    if (transition.nextApprovers.length) {
      notifyUsersByEmail('OFFICE', 'NOTIFY_APPROVAL_NEEDED', updatedOffice.code, transition.nextApprovers,
        `[VPDT] Đề xuất văn phòng ${updatedOffice.code} cần bạn phê duyệt`,
        buildApprovalNeededEmailBody({
          ticketType: 'Đề Xuất Văn Phòng', ticketNumber: updatedOffice.code, summary: updatedOffice.title,
          creatorName: updatedOffice.creatorName, creatorDept: updatedOffice.dept, createdAt: updatedOffice.createdAt,
          stepName: transition.nextStepName, previousStepNote: comment
        }));
    }
  } else if (transition.type === 'COMPLETED') {
    msg = '✅ Phê duyệt đề xuất văn phòng thành công (đã ký điện tử)!';
    notifyUsersByEmail('OFFICE', 'NOTIFY_APPROVED', updatedOffice.code, [updatedOffice.creator],
      `[VPDT] Đề xuất văn phòng ${updatedOffice.code} đã được phê duyệt`,
      `Đề xuất "${updatedOffice.title}" (${updatedOffice.code}) của bạn đã được phê duyệt hoàn tất.`,
      comment);
  } else if (transition.type === 'PARTIAL_APPROVE') {
    msg = '✅ Đã ghi nhận phê duyệt của bạn (đã ký điện tử) — đang chờ các đồng phê duyệt còn lại ở bước này.';
  }

  logSystemAction('OFFICE', `PROCESS_${actionType}`, `Xử lý đề xuất văn phòng [${updatedOffice.code}]: ${actionType}`, 'SUCCESS', updatedOffice.code);
  showApprovalToast(msg);
  closeOfficeProcessModal();
  renderOfficeReqs();
  refreshApprovalSurfaces();
}

