// ==========================================
// 2. MODULE VĂN BẢN TRÌNH / TỜ TRÌNH (SUBMISSION)
// ==========================================
// Chặn form submit ngay lập tức + xác nhận lại lựa chọn lớp bổ sung/người duyệt HỢP LỆ, rồi hiện
// hộp thoại Đồng Ý/Hủy kèm xem trước quy trình (dùng chung buildSubmissionWorkflowPreviewHTML() với
// nút "Xem Quy Trình") trước khi thực sự gửi lên server — xem doSubmitSubmissionReq() bên dưới.
function submitSubmissionReq(e) {
  e.preventDefault();
  const dept = document.getElementById('subDept').value;
  const type = document.getElementById('subType').value;
  const approvalLevel = document.getElementById('subApprovalLevel').value;
  const rule = getSubmissionApprovalLevelRule(approvalLevel);
  const { selectedLayerKeys, selectedLayerMembers } = readSelectedSubmissionLayers();

  const submissionLayers = getSubmissionApprovalLayers();
  for (const layerKey of selectedLayerKeys) {
    if (rule.locked.includes(layerKey)) {
      // Lớp bị khoá bắt buộc chỉ có card chọn người khi nhóm admin gán có NHIỀU HƠN 1 người (nhóm chỉ
      // 1 người thì dùng thẳng, không cần chọn — xem renderSubmissionApprovalLayerCheckboxes()).
      const groupMembers = (DB.submissionApprovalGroups || []).find(g => g.id === layerKey)?.members || [];
      if (groupMembers.length > 1 && (selectedLayerMembers[layerKey] || []).length !== 1) {
        const layer = submissionLayers.find(l => l.key === layerKey);
        return alert(`⛔ Vai trò bắt buộc "${layer?.label}" đang có ${groupMembers.length} người được cấu hình — vui lòng chọn ĐÚNG 1 người phê duyệt cụ thể!`);
      }
      continue;
    }
    if ((selectedLayerMembers[layerKey] || []).length === 0) {
      const layer = submissionLayers.find(l => l.key === layerKey);
      return alert(`⛔ Đã tick lớp "${layer?.label}" nhưng chưa chọn người nào duyệt — vui lòng chọn ít nhất 1 người!`);
    }
  }

  const previewHTML = buildSubmissionWorkflowPreviewHTML(type, dept, selectedLayerKeys, selectedLayerMembers, approvalLevel);
  showConfirmModal({
    title: '📜 Xác Nhận Trình Văn Bản / Tờ Trình',
    bodyHTML: `<p class="mb-2">Tờ trình sẽ đi theo đúng luồng phê duyệt sau:</p>${previewHTML}<p class="mt-3 font-semibold">Bạn có chắc chắn muốn trình văn bản này?</p>`,
    onConfirm: () => doSubmitSubmissionReq(e)
  });
}

async function doSubmitSubmissionReq(e) {
  const code = document.getElementById('subCode').value.trim();
  const dept = document.getElementById('subDept').value;
  const type = document.getElementById('subType').value;
  const title = document.getElementById('subTitle').value.trim();
  const priority = document.getElementById('subPriority').value;
  const content = document.getElementById('subContent').value.trim();
  const approvalLevel = document.getElementById('subApprovalLevel').value;
  const desiredApprovalDate = document.getElementById('subDesiredApprovalDate')?.value || null;
  const fileInput = document.getElementById('subFile');
  const extraFilesInput = document.getElementById('subExtraFiles');
  const { selectedLayerKeys, selectedLayerMembers } = readSelectedSubmissionLayers();

  if (DB.submissions.some(s => s.code === code)) {
    return alert('Mã văn bản trình / tờ trình đã tồn tại!');
  }

  let customData;
  try {
    customData = await collectDynamicFieldsData('SUBMISSION');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  let fileUrl = '', fileName = '', fileType = '';
  if (fileInput.files && fileInput.files[0]) {
    try {
      const uploaded = await uploadFileToServer(fileInput.files[0], 'submission');
      fileUrl = uploaded.fileUrl;
      fileName = uploaded.fileName;
      fileType = uploaded.fileType;
    } catch (err) {
      return alert(`⛔ Tải tệp lên thất bại: ${err.message}`);
    }
  }

  let extraFiles = [];
  if (extraFilesInput.files && extraFilesInput.files.length > 0) {
    try {
      extraFiles = await Promise.all(Array.from(extraFilesInput.files).map(f => uploadFileToServer(f, 'submission')));
    } catch (err) {
      return alert(`⛔ Tải tài liệu bổ sung thất bại: ${err.message}`);
    }
  }

  const effectiveWf = buildEffectiveSubmissionWorkflow(type, dept, selectedLayerKeys, selectedLayerMembers, approvalLevel);

  const subPayload = {
    code: code,
    dept: dept,
    type: type,
    title: title,
    priority: priority,
    content: content,
    fileName: fileName,
    fileUrl: fileUrl,
    fileType: fileType,
    extraFiles: extraFiles,
    customData: customData,
    createdAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
    status: 'PENDING',
    currentStep: 1,
    desiredApprovalDate: desiredApprovalDate,
    approvalLevel: approvalLevel,
    selectedApprovalLayers: selectedLayerKeys,
    selectedLayerMembers: selectedLayerMembers,
    effectiveSteps: effectiveWf.steps,
    effectiveApprovers: effectiveWf.approvers,
    history: [
      {
        step: 0,
        approver: currentUser.name,
        username: currentUser.username,
        action: 'CREATED',
        comment: 'Khởi tạo và trình duyệt tờ trình mới',
        time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      }
    ]
  };

  let newSub;
  try {
    const result = await callCreateAction('submissions', subPayload);
    newSub = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.submissions.unshift(newSub);
  logSystemAction('SUBMISSION', 'CREATE_SUBMISSION', `Tạo tờ trình mới [${code} - ${title}]`, 'SUCCESS', code);

  // Dùng newSub.effectiveApprovers (đã được SERVER xác minh + resolve — kể cả bước "Theo vị trí" —
  // trả về trong bản ghi vừa tạo), KHÔNG dùng effectiveWf cục bộ (có thể lệch nếu bước 1 ở chế độ
  // "Theo vị trí": client không tính ra username cụ thể nào) — cùng lý do opinionRequestees ngay dưới.
  const newSubApprovers = newSub.effectiveApprovers?.[1] || [];
  if (newSubApprovers.length) {
    notifyUsersByEmail('SUBMISSION', 'NOTIFY_APPROVAL_NEEDED', code, newSubApprovers,
      `[VPDT] Tờ trình ${code} cần bạn phê duyệt`,
      buildApprovalNeededEmailBody({
        ticketType: 'Văn Bản Trình', ticketNumber: code, summary: title,
        creatorName: currentUser.name, creatorDept: newSub.dept, createdAt: newSub.createdAt,
        stepName: 'Bước 1', deadline: newSub.desiredApprovalDate, urgency: priority
      }));
  }
  // "Xin ý kiến" — dùng danh sách từ record đã được SERVER xác minh trả về (newSub.opinionRequestees),
  // không dùng effectiveWf cục bộ, vì server mới là nơi quyết định danh sách cuối cùng.
  if (newSub.opinionRequestees && newSub.opinionRequestees.length) {
    notifyUsersByEmail('SUBMISSION', 'NOTIFY_OPINION_REQUESTED', code, newSub.opinionRequestees,
      `[VPDT] Tờ trình ${code} cần bạn cho ý kiến tham khảo`,
      `Tờ trình "${title}" (${code}) do ${currentUser.name} trình đang xin ý kiến tham khảo của bạn.`);
  }

  alert('✅ Trình văn bản / tờ trình thành công!');
  resetSubmissionForm();
  // Thu gọn form lại sau khi lưu thành công (pattern "thu gọn form nhập", 10/2026) — cùng khuôn
  // closeMhVendorForm() gọi sau submitMhVendorForm() ở module-muahang.js.
  closeSubmissionForm();
  renderSubmissionReqs();
}

// Pattern "thu gọn form nhập" (10/2026) — cùng khuôn openMhVendorForm()/closeMhVendorForm()
// (module-muahang.js): #submissionFormWrap chỉ mở khi bấm "+ Trình Văn Bản Mới", luôn thu gọn lại sau
// khi lưu thành công hoặc bấm "✕ Thu Gọn".
function openSubmissionForm() {
  document.getElementById('submissionFormWrap').classList.remove('hidden');
}
function closeSubmissionForm() {
  document.getElementById('submissionFormWrap').classList.add('hidden');
}

// resetSubmissionForm() — dùng CHUNG bởi nút "↺ Làm Mới" (data-op="confirmAndResetForm" data-arg1=
// "resetSubmissionForm", xem core.js) VÀ luồng trình thành công ở trên (trước đây 3 dòng này viết trực
// tiếp ngay tại chỗ gọi — factor ra đây để chỉ 1 nơi giữ đúng logic "trắng form", tránh 2 nơi lệch nhau
// dần theo thời gian). form.reset() gốc không tự sinh lại mã lẫn không tự dựng lại panel phê duyệt bổ
// sung (render động theo Cấp Phê Duyệt đang chọn) — 2 việc đó phải làm tường minh ngay sau reset().
function resetSubmissionForm() {
  const formEl = document.getElementById('submissionForm');
  if (formEl) formEl.reset();
  document.getElementById('subCode').value = generateSubCode();
  renderSubmissionApprovalLayerCheckboxes();
  clearSingleFileInput('subFile', 'subFileChip');
  clearMultiFileInput('subExtraFiles', 'subExtraFilesChip');
}

// Với mỗi lớp phê duyệt bổ sung, chỉ liệt kê ĐÚNG những người admin đã gán vào nhóm đó (màn "Quản Lý
// Nhóm Phê Duyệt Trình") — người trình tick chọn lớp rồi chọn CỤ THỂ ai trong nhóm tham gia duyệt tờ
// trình này (không còn bắt buộc CẢ nhóm phải duyệt như trước). Nhóm chưa có ai -> khoá checkbox lớp.
// "Phê duyệt" là 1 dropdown-checklist gọn trong ô lưới (KHÔNG dùng <select multiple> vì UX kém trong
// ô hẹp) — panel chỉ chứa các ô tick lớp; phần chọn CỤ THỂ người cho từng lớp đã tick được chuyển
// sang khối "Cấp Phê Duyệt Bổ Sung & Xin Ý Kiến" bên dưới (ẩn mặc định, chỉ hiện lớp nào đã tick).
// "Cấp Phê Duyệt Cuối Cùng" quyết định danh sách lớp nào được PHÉP hiện ra (rule.visible) và trong số
// đó lớp nào bị khoá bắt buộc tick sẵn (rule.locked) — lớp không thuộc visible bị ẨN HẲN, không render
// <input> nào cho nó nên không thể lọt vào readSelectedSubmissionLayers(). Lớp bị khoá vẫn tick được
// (checked) dù input disabled — DOM :checked của input disabled vẫn đọc đúng qua querySelectorAll.
function renderSubmissionApprovalLayerCheckboxes() {
  const panel = document.getElementById('subApprovalDropdownPanel');
  if (!panel) return;
  const levelKey = document.getElementById('subApprovalLevel')?.value;
  const rule = getSubmissionApprovalLevelRule(levelKey);
  const visibleLayers = getSubmissionApprovalLayers().filter(l => rule.visible.includes(l.key));

  panel.innerHTML = visibleLayers.map(layer => {
    const groupUsers = ((DB.submissionApprovalGroups || []).find(g => g.id === layer.key)?.members || [])
      .map(un => DB.users.find(u => u.username === un))
      .filter(Boolean);
    const locked = rule.locked.includes(layer.key);
    const disabled = locked || groupUsers.length === 0;
    // Lớp bắt buộc CHỈ CÓ 1 người trong nhóm -> ghi rõ tên ngay đây (dùng thẳng người đó, không cần
    // chọn); NHIỀU người -> nhắc "chọn tiếp" ở card riêng bên dưới (xem đoạn rule.locked.forEach() ngay
    // dưới hàm này).
    const lockedNote = locked
      ? (groupUsers.length === 1
          ? `<span class="block text-[10px] text-emerald-600">Người duyệt: ${escapeHtml(groupUsers[0].name)} (tự động — chỉ có 1 người được cấu hình).</span>`
          : (groupUsers.length > 1 ? `<span class="block text-[10px] text-sky-600">⚠️ Có ${groupUsers.length} người được cấu hình — chọn cụ thể ở khối bên dưới.</span>` : ''))
      : '';

    return `
      <label class="flex items-start gap-1.5 text-xs p-1 rounded ${disabled ? 'opacity-50' : 'cursor-pointer hover:bg-amber-50'}">
        <input type="checkbox" class="sub-layer-toggle mt-0.5" value="${layer.key}" ${locked ? 'checked' : ''} ${disabled ? 'disabled' : ''} data-op-change="onSubApprovalLayerToggle" data-arg0="${layer.key}">
        <span>
          <span class="font-semibold text-gray-700">${escapeHtml(layer.label)}</span>
          ${locked ? `<span class="block text-[10px] text-amber-600 italic">Bắt buộc theo cấp phê duyệt đã chọn.</span>${lockedNote}`
            : (disabled ? `<span class="block text-[10px] text-gray-400 italic">Admin chưa gán thành viên nào cho nhóm này.</span>` : '')}
        </span>
      </label>
    `;
  }).join('');

  const section = document.getElementById('subApprovalLayersSection');
  const container = document.getElementById('subApprovalLayersContainer');
  if (section) section.classList.add('hidden');
  if (container) container.innerHTML = '';
  // Lớp bị khoá bắt buộc (vd. TGD, Trợ Lý/Thư Ký ở cấp TGD) là kết quả CHẮC CHẮN của cấp phê duyệt đã
  // chọn, không phải lựa chọn của người trình — nên CHỈ hiện card chọn người khi nhóm admin gán có
  // NHIỀU HƠN 1 người (cần "chọn tiếp" đúng 1 người cụ thể); nhóm chỉ 1 người thì dùng thẳng luôn, xem
  // lockedNote ở trên (xem buildEffectiveSubmissionWorkflow()). Card chọn ĐÚNG 1 người (không phải
  // nhiều như lớp tuỳ chọn), xem renderLockedLayerSingleApproverCard() ở core.js.
  rule.locked.forEach(layerKey => {
    const layer = visibleLayers.find(l => l.key === layerKey);
    if (!layer) return;
    const groupUsers = ((DB.submissionApprovalGroups || []).find(g => g.id === layerKey)?.members || [])
      .map(un => DB.users.find(u => u.username === un))
      .filter(Boolean)
      .filter(u => u.active !== false);
    if (groupUsers.length > 1) {
      renderLockedLayerSingleApproverCard('subApprovalLayersContainer', layerKey, layer.label, groupUsers, 'sub-layer-single-approver', 'bg-amber-50/60');
    }
  });
  if (section) section.classList.toggle('hidden', container.children.length === 0);
  updateSubApprovalDropdownLabel();
}

function toggleSubApprovalDropdown(e) {
  e.stopPropagation();
  document.getElementById('subApprovalDropdownPanel')?.classList.toggle('hidden');
}

document.addEventListener('click', (ev) => {
  const panel = document.getElementById('subApprovalDropdownPanel');
  const btn = document.getElementById('subApprovalDropdownBtn');
  if (!panel || panel.classList.contains('hidden')) return;
  if (!panel.contains(ev.target) && ev.target !== btn && !btn?.contains(ev.target)) panel.classList.add('hidden');
});

function updateSubApprovalDropdownLabel() {
  const labelEl = document.getElementById('subApprovalDropdownLabel');
  if (!labelEl) return;
  const checked = [...document.querySelectorAll('#subApprovalDropdownPanel input.sub-layer-toggle:checked')];
  if (checked.length === 0) {
    labelEl.textContent = '-- Chọn cấp phê duyệt --';
    labelEl.className = 'text-gray-500 truncate';
  } else {
    const labels = checked.map(cb => getSubmissionApprovalLayers().find(l => l.key === cb.value)?.label || cb.value);
    labelEl.textContent = checked.length <= 2 ? labels.join(', ') : `Đã chọn ${checked.length} lớp`;
    labelEl.className = 'text-gray-800 font-semibold truncate';
  }
}

// Tick/bỏ tick 1 lớp trong dropdown "Phê duyệt" — thêm/gỡ đúng 1 card chọn người trong khối "Cấp Phê
// Duyệt Bổ Sung & Xin Ý Kiến" bên dưới form, và ẩn cả khối đó nếu không còn lớp nào được chọn.
function onSubApprovalLayerToggle(layerKey) {
  const toggle = document.querySelector(`.sub-layer-toggle[value="${layerKey}"]`);
  const checked = !!toggle?.checked;
  const layer = getSubmissionApprovalLayers().find(l => l.key === layerKey);
  const container = document.getElementById('subApprovalLayersContainer');
  const section = document.getElementById('subApprovalLayersSection');

  if (checked) {
    // Tài khoản đã khoá không hiện trong nguồn tìm-để-thêm-mới nữa (Yêu cầu 1) — không ảnh hưởng người
    // đã được gán từ trước (DB.submissionApprovalGroups vẫn giữ nguyên username cũ, chỉ ẩn ở đây).
    const groupUsers = ((DB.submissionApprovalGroups || []).find(g => g.id === layerKey)?.members || [])
      .map(un => DB.users.find(u => u.username === un))
      .filter(Boolean)
      .filter(u => u.active !== false);
    const card = document.createElement('div');
    card.id = `subLayerCard_${layerKey}`;
    card.className = 'border rounded p-2 bg-amber-50/60 min-w-[220px]';
    card.innerHTML = `
      <div class="font-semibold text-gray-700 mb-1">${escapeHtml(layer?.label || layerKey)}</div>
      <div id="subLayerMemberPicker_${layerKey}"></div>
    `;
    container.appendChild(card);
    renderPeopleMultiSelect(`subLayerMemberPicker_${layerKey}`, groupUsers, [], 'sub-layer-member', { 'data-layer': layerKey });
  } else {
    pmsClear(`subLayerMemberPicker_${layerKey}`);
    document.getElementById(`subLayerCard_${layerKey}`)?.remove();
  }

  if (section) section.classList.toggle('hidden', container.children.length === 0);
  updateSubApprovalDropdownLabel();
}

// Cùng khuôn renderSubmissionApprovalLayerCheckboxes()/toggleSubApprovalDropdown()/
// updateSubApprovalDropdownLabel()/onSubApprovalLayerToggle() ở trên nhưng cho form Hợp đồng — dùng
// getContractApprovalLayers()/DB.contractApprovalGroups riêng, không có nhánh "Xin ý kiến" (mọi nhóm
// Hợp Đồng đều blocking).
function renderContractApprovalLayerCheckboxes() {
  const panel = document.getElementById('contractApprovalDropdownPanel');
  if (!panel) return;
  const levelKey = document.getElementById('contractApprovalLevel')?.value;
  const rule = getContractApprovalLevelRule(levelKey);
  const visibleLayers = getContractApprovalLayers().filter(l => rule.visible.includes(l.key));

  panel.innerHTML = visibleLayers.map(layer => {
    const groupUsers = ((DB.contractApprovalGroups || []).find(g => g.id === layer.key)?.members || [])
      .map(un => DB.users.find(u => u.username === un))
      .filter(Boolean);
    const locked = rule.locked.includes(layer.key);
    const disabled = locked || groupUsers.length === 0;
    // Lớp bắt buộc CHỈ CÓ 1 người trong nhóm -> ghi rõ tên ngay đây (dùng thẳng người đó, không cần
    // chọn); NHIỀU người -> nhắc "chọn tiếp" ở card riêng bên dưới (xem rule.locked.forEach() ngay dưới).
    const lockedNote = locked
      ? (groupUsers.length === 1
          ? `<span class="block text-[10px] text-emerald-600">Người duyệt: ${escapeHtml(groupUsers[0].name)} (tự động — chỉ có 1 người được cấu hình).</span>`
          : (groupUsers.length > 1 ? `<span class="block text-[10px] text-sky-600">⚠️ Có ${groupUsers.length} người được cấu hình — chọn cụ thể ở khối bên dưới.</span>` : ''))
      : '';

    return `
      <label class="flex items-start gap-1.5 text-xs p-1 rounded ${disabled ? 'opacity-50' : 'cursor-pointer hover:bg-cyan-50'}">
        <input type="checkbox" class="contract-layer-toggle mt-0.5" value="${layer.key}" ${locked ? 'checked' : ''} ${disabled ? 'disabled' : ''} data-op-change="onContractApprovalLayerToggle" data-arg0="${layer.key}">
        <span>
          <span class="font-semibold text-gray-700">${escapeHtml(layer.label)}</span>
          ${locked ? `<span class="block text-[10px] text-amber-600 italic">Bắt buộc theo cấp phê duyệt đã chọn.</span>${lockedNote}`
            : (disabled ? `<span class="block text-[10px] text-gray-400 italic">Admin chưa gán thành viên nào cho nhóm này.</span>` : '')}
        </span>
      </label>
    `;
  }).join('');

  const section = document.getElementById('contractApprovalLayersSection');
  const container = document.getElementById('contractApprovalLayersContainer');
  if (section) section.classList.add('hidden');
  if (container) container.innerHTML = '';
  // Lớp bị khoá bắt buộc CHỈ hiện card chọn người khi nhóm admin gán có NHIỀU HƠN 1 người (cần "chọn
  // tiếp" đúng 1 người cụ thể, xem renderLockedLayerSingleApproverCard() ở core.js) — nhóm chỉ 1 người
  // thì dùng thẳng luôn (xem lockedNote ở trên), KHÔNG còn hiện card cho mọi lớp locked như trước.
  rule.locked.forEach(layerKey => {
    const layer = visibleLayers.find(l => l.key === layerKey);
    if (!layer) return;
    const groupUsers = ((DB.contractApprovalGroups || []).find(g => g.id === layerKey)?.members || [])
      .map(un => DB.users.find(u => u.username === un))
      .filter(Boolean)
      .filter(u => u.active !== false);
    if (groupUsers.length > 1) {
      renderLockedLayerSingleApproverCard('contractApprovalLayersContainer', layerKey, layer.label, groupUsers, 'contract-layer-single-approver', 'bg-cyan-50/60');
    }
  });
  if (section) section.classList.toggle('hidden', container.children.length === 0);
  updateContractApprovalDropdownLabel();
}

function toggleContractApprovalDropdown(e) {
  e.stopPropagation();
  document.getElementById('contractApprovalDropdownPanel')?.classList.toggle('hidden');
}

document.addEventListener('click', (ev) => {
  const panel = document.getElementById('contractApprovalDropdownPanel');
  const btn = document.getElementById('contractApprovalDropdownBtn');
  if (!panel || panel.classList.contains('hidden')) return;
  if (!panel.contains(ev.target) && ev.target !== btn && !btn?.contains(ev.target)) panel.classList.add('hidden');
});

function updateContractApprovalDropdownLabel() {
  const labelEl = document.getElementById('contractApprovalDropdownLabel');
  if (!labelEl) return;
  const checked = [...document.querySelectorAll('#contractApprovalDropdownPanel input.contract-layer-toggle:checked')];
  if (checked.length === 0) {
    labelEl.textContent = '-- Chọn cấp phê duyệt --';
    labelEl.className = 'text-gray-500 truncate';
  } else {
    const labels = checked.map(cb => getContractApprovalLayers().find(l => l.key === cb.value)?.label || cb.value);
    labelEl.textContent = checked.length <= 2 ? labels.join(', ') : `Đã chọn ${checked.length} lớp`;
    labelEl.className = 'text-gray-800 font-semibold truncate';
  }
}

function onContractApprovalLayerToggle(layerKey) {
  const toggle = document.querySelector(`.contract-layer-toggle[value="${layerKey}"]`);
  const checked = !!toggle?.checked;
  const layer = getContractApprovalLayers().find(l => l.key === layerKey);
  const container = document.getElementById('contractApprovalLayersContainer');
  const section = document.getElementById('contractApprovalLayersSection');

  if (checked) {
    // Tài khoản đã khoá không hiện trong nguồn tìm-để-thêm-mới nữa (Yêu cầu 1) — không ảnh hưởng người
    // đã được gán từ trước (DB.contractApprovalGroups vẫn giữ nguyên username cũ, chỉ ẩn ở đây).
    const groupUsers = ((DB.contractApprovalGroups || []).find(g => g.id === layerKey)?.members || [])
      .map(un => DB.users.find(u => u.username === un))
      .filter(Boolean)
      .filter(u => u.active !== false);
    const card = document.createElement('div');
    card.id = `contractLayerCard_${layerKey}`;
    card.className = 'border rounded p-2 bg-cyan-50/60 min-w-[220px]';
    card.innerHTML = `
      <div class="font-semibold text-gray-700 mb-1">${escapeHtml(layer?.label || layerKey)}</div>
      <div id="contractLayerMemberPicker_${layerKey}"></div>
    `;
    container.appendChild(card);
    renderPeopleMultiSelect(`contractLayerMemberPicker_${layerKey}`, groupUsers, [], 'contract-layer-member', { 'data-layer': layerKey });
  } else {
    pmsClear(`contractLayerMemberPicker_${layerKey}`);
    document.getElementById(`contractLayerCard_${layerKey}`)?.remove();
  }

  if (section) section.classList.toggle('hidden', container.children.length === 0);
  updateContractApprovalDropdownLabel();
}

// Xem trước quy trình Phê Duyệt HĐ dựa trên Phòng ban/lớp bổ sung đã chọn NGAY LÚC NÀY trên form.
function previewContractApprovalWorkflow() {
  const dept = document.getElementById('contractDept').value;
  if (!dept) return alert('Vui lòng chọn Phòng Ban Quản Lý trước khi xem quy trình!');
  const contractType = document.getElementById('contractType')?.value || '';
  const approvalLevel = document.getElementById('contractApprovalLevel')?.value || 'KHAC';
  const { selectedLayerKeys, selectedLayerMembers } = readSelectedContractLayers();

  document.getElementById('viewModalTitle').innerText = '🔍 Xem Trước Quy Trình Phê Duyệt Hợp Đồng';
  document.getElementById('viewModalSub').innerText = `Phòng ban: ${dept}`;
  document.getElementById('viewModalFooterInfo').innerText = 'Chỉ mang tính tham khảo — quy trình thật sự do server xác minh lại khi bạn bấm Gửi phê duyệt.';
  document.getElementById('viewModalContent').innerHTML = buildContractApprovalWorkflowPreviewHTML(contractType, dept, selectedLayerKeys, selectedLayerMembers, approvalLevel);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

function onSubFilterChange() {
  resetListPage('sub');
  renderSubmissionReqs();
}
function resetSubFilters() {
  document.getElementById('filterDeptSub').value = '';
  document.getElementById('filterStatusSub').value = '';
  document.getElementById('filterFromDateSub').value = '';
  document.getElementById('filterToDateSub').value = '';
  document.getElementById('filterKeywordSub').value = '';
  resetListPage('sub');
  renderSubmissionReqs();
}

function filterSubByCard(status) {
  applyDashboardCardFilter({ filterStatusSub: status }, 'sub', renderSubmissionReqs);
}

function renderSubmissionReqs() {
  const tbody = document.getElementById('submissionTableBody');
  if (!tbody) return;

  // LÀM GỌN (11/2026, "Việc D"): bỏ bộ lọc client `canViewSub()` lỗi thời — tự code lại 1 bản
  // scopeAllows() 3-tham-số không hề biết tới deptViewScopeConfig (extraViewers/managerCanView/mode),
  // đã LỆCH với server (canViewSubmission(), lib/recordViewScope.js) từ trước đợt này. `DB.submissions`
  // server đã lọc sẵn ĐÚNG phạm vi thật (GET /api/data, filterSubmissionsForUser()) — dùng thẳng,
  // không cần lọc lại, khớp đúng khuôn đã áp cho Tài Liệu (module-tailieu.js).
  const deptFilter = document.getElementById('filterDeptSub')?.value || '';
  const statusFilter = document.getElementById('filterStatusSub')?.value || '';
  const fromDate = document.getElementById('filterFromDateSub')?.value || '';
  const toDate = document.getElementById('filterToDateSub')?.value || '';
  const keyword = (document.getElementById('filterKeywordSub')?.value || '').trim();

  // Thẻ dashboard — đếm trên toàn bộ tờ trình trong phạm vi quyền xem (không phụ thuộc dept/ngày/từ
  // khoá đang lọc), bấm thẻ sẽ set filterStatusSub rồi lọc lại danh sách bên dưới.
  const scopedSubs = DB.submissions;
  const subDashCards = [
    { key: '', label: 'Tổng Tờ Trình', count: scopedSubs.length, colorClass: 'border-l-blue-500' },
    { key: 'PENDING', label: 'Đang Chờ Duyệt', count: scopedSubs.filter(s => s.status === 'PENDING').length, colorClass: 'border-l-yellow-500' },
    { key: 'APPROVED', label: 'Đã Phê Duyệt', count: scopedSubs.filter(s => s.status === 'APPROVED').length, colorClass: 'border-l-green-500' },
    { key: 'REJECTED', label: 'Từ Chối / Trả Về', count: scopedSubs.filter(s => s.status === 'REJECTED').length, colorClass: 'border-l-red-500' }
  ];
  document.getElementById('subDashboardCards').innerHTML = buildDashboardCardsHTML(subDashCards, statusFilter, 'filterSubByCard');

  const visibleSubs = DB.submissions.filter(sub => {
    if (deptFilter && sub.dept !== deptFilter) return false;
    if (statusFilter && sub.status !== statusFilter) return false;
    if (!isInDateRange(sub.createdAt, fromDate, toDate)) return false;
    // Mở rộng tìm kiếm (10/2026, theo phản hồi người dùng): soát thêm phòng ban, username người trình,
    // loại tờ trình và độ khẩn — không chỉ 4 trường hiển thị sẵn trên bảng.
    if (!matchesKeywordFields([sub.code, sub.title, sub.content, sub.creatorName, sub.creator, sub.dept, sub.type, sub.priority, ...customDataSearchValues(sub.customData)], keyword)) return false;

    return true;
  });

  document.getElementById('paginationContainer_sub').innerHTML = buildPaginationBoxHTML('sub', 'renderSubmissionReqs');
  const pageSubs = paginateList('sub', sortByCreatedAtDesc(visibleSubs), 'renderSubmissionReqs', 'tờ trình');

  if (pageSubs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="text-center p-6 text-gray-500 italic">Không tìm thấy tờ trình phù hợp.</td></tr>`;
    moduleRefreshLastUpdatedLabel('submissionsLastUpdated');
    return;
  }

  tbody.innerHTML = pageSubs.map(sub => {
    const resolvedWf = resolveSubmissionWorkflow(sub);
    const wf = { steps: resolvedWf.steps };

    const currentStepApprovers = resolveEffectiveStepApprovers(resolvedWf, sub.currentStep);
    const canApprove = (sub.status === 'PENDING') && canApproveStep(currentUser, currentStepApprovers, sub.history, sub.currentStep);

    // Giai đoạn 3a "HCRC Workspace Refresh" (11/2026): badge trạng thái đổi sang .badge-* DÙNG CHUNG
    // (app.css), cùng đợt + cùng khuôn với renderDocs() (module-tailieu.js). "Chờ xác nhận thay thế"
    // gộp chung bucket info với "đang chờ duyệt" (cả 2 đều là "cần phản hồi/xử lý từ 1 phía"), không
    // giữ riêng màu tím (purple) để không lệch khỏi đúng 4+1 màu đã chuẩn hoá.
    // "bước đã làm/tổng bước" (11/2026, yêu cầu người dùng) — xem chú thích tại
    // getWorkflowStepProgress()/workflowStepProgressText() (core.js).
    const stepRatioText = workflowStepProgressText(resolvedWf, sub.currentStep, sub.status);
    let progressBadge = '';
    if (sub.status === 'APPROVED') {
      progressBadge = `<span class="badge-success">✅ Đã phê duyệt hoàn tất${stepRatioText ? ` (${stepRatioText})` : ''}</span>`;
    } else if (sub.status === 'REJECTED') {
      progressBadge = `<span class="badge-danger">❌ Bị từ chối / Trả về${stepRatioText ? ` (bước ${stepRatioText})` : ''}</span>`;
    } else if (sub.status === 'DRAFT') {
      progressBadge = `<span class="badge-warning">✏️ Cần bổ sung — chờ sửa lại</span>`;
    } else if (sub.pendingFileProposal) {
      progressBadge = `<span class="badge-info">📄 Chờ người trình xác nhận thay thế tờ trình</span>`;
    } else {
      const stepName = wf.steps[sub.currentStep - 1]?.name || `Bước ${sub.currentStep}`;
      const progressText = getStepApprovalProgressText(currentStepApprovers, sub.history, sub.currentStep, wf.steps[sub.currentStep - 1]?.anyApprover);
      progressBadge = `<span class="badge-info">⏳ Bước ${stepRatioText} — đang chờ: ${escapeHtml(stepName)}${escapeHtml(progressText)}</span>`;
    }

    const overdueBadge = buildApprovalOverdueBadgeHTML('submissions', sub);
    if (overdueBadge) progressBadge += ` ${overdueBadge}`;

    const hasTask = DB.tasks.some(t => t.sourceType === 'SUBMISSION' && t.sourceCode === sub.code);
    const taskStatusBadge = hasTask
      ? `<span class="px-2 py-1 bg-emerald-100 text-emerald-800 rounded text-xs font-bold" title="Đã tự động tạo Công việc theo dõi khi phê duyệt">✅ Đã có công việc</span>`
      : `<span class="text-gray-400 italic text-xs">Chưa giao việc</span>`;

    return `
      <tr class="hover:bg-gray-50 border-b">
        <td class="border p-2 font-mono font-bold text-amber-800">${escapeHtml(sub.code)}</td>
        <td class="border p-2">
          <div class="font-bold text-gray-800">${escapeHtml(sub.title)}</div>
          <div class="text-xs text-gray-500 line-clamp-2">${escapeHtml(sub.content)}</div>
        </td>
        <td class="border p-2">
          <div class="font-semibold">${escapeHtml(sub.dept)}</div>
          <div class="text-gray-500 text-[11px]">${escapeHtml(sub.creatorName)}</div>
        </td>
        <td class="border p-2">
          <div>${escapeHtml(sub.type)}</div>
          <div class="text-rose-600 font-bold">${escapeHtml(sub.priority)}</div>
        </td>
        <td class="border p-2">${progressBadge}</td>
        <td class="border p-2 text-center">${taskStatusBadge}</td>
        <td class="border p-2 text-center whitespace-nowrap text-gray-500">${sub.createdAt ? escapeHtml(sub.createdAt) : (sub.id ? escapeHtml(new Date(sub.id).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })) : '')}</td>
        <td class="border p-2 text-center space-x-1">
          ${(() => {
            // Đang có đề xuất thay thế tệp CHỜ chính người trình xác nhận (xem
            // openTroLyThuKyProposeFileForm()/openResolveFileProposalModal() bên dưới) — ưu tiên hiện
            // nút này thay cho Bút phê/Duyệt hay Chi tiết.
            const primaryBtnHTML = (sub.pendingFileProposal && sub.creator === currentUser.username)
              ? `<button data-op="openResolveFileProposalModal" data-arg0="${sub.id}" class="px-2.5 py-1 bg-purple-600 text-white rounded text-xs hover:opacity-90 font-bold">📄 Xác Nhận Thay Thế</button>`
              : canApprove
                ? `<button data-op="openProcessSubmissionModal" data-arg0="${sub.id}" class="px-2.5 py-1 bg-emerald-600 text-white rounded text-xs hover:opacity-90 font-bold">✍️ Bút phê / Duyệt</button>`
                : `<button data-op="runSubmissionAction" data-arg0="${sub.id}" data-arg1="process" class="px-2.5 py-1 bg-gray-600 text-white rounded text-xs hover:opacity-90 font-bold">👁️ Chi tiết</button>`;
            const secondaryOptions = [];
            const canDL = canDownloadFile(currentUser, 'submission', sub.dept, sub.creator);
            if (sub.status === 'APPROVED') {
              secondaryOptions.push({ value: 'viewSlip', label: '👁️ Xem Phiếu' });
              if (canDL) {
                secondaryOptions.push({ value: 'downloadSlip', label: '⬇️ Tải phiếu' });
              }
              if (!hasTask && canManageTasks(currentUser)) {
                secondaryOptions.push({ value: 'createTask', label: '📌 Giao việc' });
              }
            }
            if (canDL && (sub.fileUrl || (sub.extraFiles && sub.extraFiles.length))) {
              secondaryOptions.push({ value: 'downloadAll', label: '📎 Tải All' });
            }
            // "Sửa & Gửi Lại" — chính người trình HOẶC admin, chỉ khi đang cần bổ sung (NHÁP do
            // confirmProcessSubmission('REQUEST_CHANGES'), xem openBosungEditModal()).
            // LỖI ĐÃ VÁ (re-audit lần 8, mức TB — "Mirror lệch: nút Sửa & Gửi Lại không hiện cho Admin"):
            // server (editSubmissionDraft(), lib/recordActions.js) đã mở lối thoát cho admin sửa NHÁP của
            // người khác (phòng trường hợp người trình đã nghỉ việc) từ đợt vá rà soát vòng 2, nhưng điều
            // kiện hiện nút ở đây CHƯA theo kịp — admin vẫn không thấy nút, phải gọi API trực tiếp mới sửa
            // được. Thêm `|| currentUser.perms?.admin`, cùng khuôn module-tailieu.js (sửa cùng đợt).
            if (sub.status === 'DRAFT' && (sub.creator === currentUser.username || currentUser.perms?.admin)) {
              secondaryOptions.push({ value: 'editDraft', label: '✏️ Sửa & Gửi Lại' });
            }
            if (currentUser.perms?.admin) secondaryOptions.push({ value: 'delete', label: '🗑️ Xóa' });
            return buildActionCell(sub.id, primaryBtnHTML, secondaryOptions, 'runSubmissionAction');
          })()}
        </td>
      </tr>
    `;
  }).join('');
  // "🔄 Làm Mới" (11/2026) — cập nhật mốc "Cập nhật lúc..." ở MỌI lượt renderSubmissionReqs() (cả đổi
  // bộ lọc lẫn bấm nút refresh thật), cùng khuôn updateApprovalHubLastUpdatedLabel() (core-approvalhub.js).
  moduleRefreshLastUpdatedLabel('submissionsLastUpdated');
}

// "🔄 Làm Mới" TAY cho màn Văn Bản Trình (11/2026, "Việc D") — bấm vào CHỈ làm mới đúng dữ liệu/giao diện
// màn Văn Bản Trình, không điều hướng/không ảnh hưởng màn khác. DB.submissions thuộc payload chính GET
// /api/data nên KHÔNG truyền opts.lazyGroup.
async function refreshSubmissions() {
  await refreshModuleScreen(document.getElementById('submissionsRefreshBtn'), renderSubmissionReqs);
  moduleRefreshLastUpdatedLabel('submissionsLastUpdated');
}

// Hàm điều phối cho khối "Thao Tác" của Văn bản trình (xem buildActionCell()).
function runSubmissionAction(id, action) {
  switch (action) {
    case 'process': openProcessSubmissionModal(id); break;
    case 'viewSlip': viewSubmissionApprovalSlip(id); break;
    case 'downloadSlip': downloadSubmissionApprovalSlip(id); break;
    case 'createTask': createTaskFromSubmission(id); break;
    case 'downloadAll': downloadAllSubmissionFiles(id); break;
    case 'editDraft': openBosungEditModal('submissions', id); break;
    case 'delete': deleteSubmissionAction(id); break;
  }
}

function deleteSubmissionAction(id) {
  const sub = DB.submissions.find(s => s.id === id);
  if (!sub) return;
  deleteRecordAdminOnly('submissions', id, `tờ trình ${sub.code}`, () => {
    DB.submissions = DB.submissions.filter(x => x.id !== id);
    logSystemAction('SUBMISSION', 'DELETE_SUBMISSION', `Xóa tờ trình [${sub.code} - ${sub.title}]`, 'SUCCESS', sub.code);
    renderSubmissionReqs();
  });
}

// "Tải All" — tải TOÀN BỘ tệp gốc đã đính kèm (Tờ trình + mọi Tài liệu bổ sung theo tờ trình), KHÔNG
// gồm Phiếu Phê Duyệt (chứng từ hệ thống tự tạo, tải riêng qua "Tải phiếu"). Trình duyệt có thể chặn
// nhiều lượt tải liên tiếp trong CÙNG 1 tick — giãn cách nhẹ (150ms/tệp) để tải đủ tất cả.
function downloadAllSubmissionFiles(subId) {
  const sub = DB.submissions.find(s => s.id === subId);
  if (!sub) return;
  if (!canDownloadFile(currentUser, 'submission', sub.dept, sub.creator)) {
    return alert('⛔ Bạn không có quyền tải tệp của văn bản trình này!');
  }

  const files = [];
  if (sub.fileUrl || sub.fileData) {
    const name = sub.fileName || sub.code;
    files.push({ url: attachmentDownloadUrl(sub.fileUrl, sub.fileData, name, sub.code), name });
  }
  (sub.extraFiles || []).forEach((ef, idx) => {
    if (ef.fileUrl) {
      const name = ef.fileName || `${sub.code}-${idx + 1}`;
      files.push({ url: attachmentDownloadUrl(ef.fileUrl, null, name, sub.code), name });
    }
  });

  if (files.length === 0) return alert('Văn bản trình này chưa có tệp đính kèm nào để tải.');

  files.forEach((f, idx) => {
    setTimeout(() => {
      const link = document.createElement('a');
      link.href = f.url;
      link.download = f.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
    }, idx * 150);
  });
}

function openProcessSubmissionModal(subId) {
  currentProcessingSubId = subId;
  const sub = DB.submissions.find(s => s.id === subId);
  if (!sub) return;

  const wfConfig = resolveSubmissionWorkflow(sub);

  document.getElementById('subModalTitle').innerText = `📜 Bút Phê & Xử Lý: ${sub.title} (${sub.code})`;
  document.getElementById('subModalSub').innerText = `Phòng ban: ${sub.dept} | Người trình: ${sub.creatorName} | Độ khẩn: ${sub.priority}`;

  const overdueBadgeHTML = buildApprovalOverdueBadgeHTML('submissions', sub);
  let detailsHTML = overdueBadgeHTML ? `<div class="mb-1">${overdueBadgeHTML}</div>` : '';
  detailsHTML += `
    <div class="grid grid-cols-2 gap-2 text-xs">
      <div><b>Loại tờ trình:</b> ${escapeHtml(sub.type)}</div>
      <div><b>Ngày trình:</b> ${escapeHtml(sub.createdAt)}</div>
      <div class="col-span-2"><b>Nội dung chi tiết:</b> <p class="bg-white p-2 rounded border mt-1">${escapeHtml(sub.content)}</p></div>
    </div>
  `;

  if (sub.customData && Object.keys(sub.customData).length > 0) {
    detailsHTML += `<div class="border-t pt-2 mt-2 font-semibold">Trường dữ liệu mở rộng:</div><div class="grid grid-cols-2 gap-2 text-xs">`;
    for (let key in sub.customData) {
      detailsHTML += `<div><b>${escapeHtml(key)}:</b> ${escapeHtml(sub.customData[key])}</div>`;
    }
    detailsHTML += `</div>`;
  }

  const subFileSrc = sub.fileUrl || sub.fileData;
  const canDL = canDownloadFile(currentUser, 'submission', sub.dept, sub.creator);
  if (subFileSrc) {
    detailsHTML += `
      <div class="border-t pt-2 mt-2 flex items-center justify-between gap-2">
        <span><b>📎 Tờ trình:</b> ${escapeHtml(sub.fileName || '')}</span>
        <div class="flex gap-1">
          <button type="button" data-op="viewSubmissionAttachment" data-arg0="${sub.id}" class="px-2 py-1 bg-blue-600 text-white rounded text-[11px] font-bold hover:bg-blue-700">👁️ Xem</button>
          ${canDL
            ? `<a href="${attachmentDownloadUrl(sub.fileUrl, sub.fileData, sub.fileName || sub.code, sub.code)}" download="${escapeHtml(sub.fileName || sub.code)}" class="px-2 py-1 bg-slate-600 text-white rounded text-[11px] font-bold hover:bg-slate-700">⬇️ Tải</a>`
            : `<span class="text-[11px] text-gray-400 italic">Không có quyền tải tệp</span>`}
        </div>
      </div>
    `;
  }

  if (sub.extraFiles && sub.extraFiles.length > 0) {
    const extraRows = sub.extraFiles.map((ef, idx) => `
      <div class="flex items-center justify-between gap-2 ${idx > 0 ? 'border-t pt-1.5 mt-1.5' : ''}">
        <span class="truncate">📎 ${escapeHtml(ef.fileName || '')}</span>
        <div class="flex gap-1 shrink-0">
          <button type="button" data-op="viewSubmissionExtraFile" data-arg0="${sub.id}" data-arg1="${idx}" class="px-2 py-1 bg-blue-600 text-white rounded text-[11px] font-bold hover:bg-blue-700">👁️ Xem</button>
          ${canDL
            ? `<a href="${attachmentDownloadUrl(ef.fileUrl, null, ef.fileName || `${sub.code}-${idx + 1}`, sub.code)}" download="${escapeHtml(ef.fileName || `${sub.code}-${idx + 1}`)}" class="px-2 py-1 bg-slate-600 text-white rounded text-[11px] font-bold hover:bg-slate-700">⬇️ Tải</a>`
            : `<span class="text-[11px] text-gray-400 italic">Không có quyền tải tệp</span>`}
        </div>
      </div>
    `).join('');
    detailsHTML += `
      <div class="border-t pt-2 mt-2">
        <div class="font-semibold mb-1">📎 Tài liệu bổ sung theo tờ trình:</div>
        <div class="space-y-1">${extraRows}</div>
      </div>
    `;
  }

  document.getElementById('subModalDetails').innerHTML = detailsHTML;
  document.getElementById('txtSubmissionComment').value = '';

  // Render history — hiện kèm chức danh (nếu có) dưới tên, đồng bộ với chân ký ở Phiếu Phê Duyệt
  // (buildApprovalSignatureColumnHTML).
  const historyHTML = (sub.history || []).map(h => {
    const jobTitle = getUserJobTitle(h.username);
    return `
    <div class="bg-white p-2 rounded border text-xs space-y-1">
      <div class="flex justify-between font-bold text-gray-700">
        <span>${escapeHtml(h.approver)} (${escapeHtml(h.username)})${jobTitle ? ` <span class="text-gray-400 font-normal italic">— ${escapeHtml(jobTitle)}</span>` : ''}</span>
        <span class="text-gray-400 font-normal">${escapeHtml(h.time)}</span>
      </div>
      <div class="text-gray-600">Hành động: <span class="font-bold text-blue-600">${escapeHtml(h.action)}</span></div>
      ${h.fileName ? `<div class="text-gray-700">📎 Tệp thay thế đề xuất: ${escapeHtml(h.fileName)}</div>` : ''}
      ${h.comment ? `<div class="text-gray-800 bg-amber-50 p-1.5 rounded border italic">"${escapeHtml(h.comment)}"</div>` : ''}
    </div>
  `;
  }).join('');
  // Quy trình phê duyệt đầy đủ (10/2026, yêu cầu người dùng: "muốn xem ai đã phê duyệt và ai chưa phê
  // duyệt") — bổ sung CHO (không thay thế) historyHTML phía trên.
  const wfStepsStatusHTML = buildWorkflowStepsStatusHTML(wfConfig, sub.history, sub.currentStep, sub.status);
  document.getElementById('subModalHistory').innerHTML = wfStepsStatusHTML + (historyHTML || '<div class="text-gray-400 italic">Chưa có lịch sử xử lý.</div>');

  renderSubModalOpinions(sub);
  renderSubModalOpinionWarning(sub, wfConfig);
  renderSubModalForward(sub);

  const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, sub.currentStep);
  const canApprove = (sub.status === 'PENDING') && canApproveStep(currentUser, currentStepApprovers, sub.history, sub.currentStep);
  // Nhóm được admin cấp cờ "Cho phép đề xuất thay thế file" (allowFileReplacementProposal — đợt "Nhóm
  // Phê Duyệt Trình tự cấu hình" 10/2026, TRƯỚC ĐÂY hardcode cố định riêng cho khoá "TRO_LY_THU_KY"/Bộ
  // Phận Trợ Lý-Thư Ký, nay admin tự gán được cho nhóm bất kỳ — xem defaults.js) có thêm lựa chọn "Thay
  // thế toàn bộ tờ trình" khi ấn Yêu Cầu Bổ Sung — xem openTroLyThuKyBoSungChoice()/
  // lib/workflowEngine.js PROPOSE_FILE_REPLACEMENT. v15.8 — GIỮ NGUYÊN hành vi này cho nhóm được cấp
  // cờ, CỘNG THÊM lựa chọn tương tự ở ĐÚNG bước phê duyệt CUỐI CÙNG của quy trình (isFinalStep, bất kể
  // nhóm nào — TGD/PTGD/GD_PGD tuỳ mức "Cấp Phê Duyệt Cuối Cùng" người trình đã chọn), khớp gate server
  // ở lib/workflowEngine.js PROPOSE_FILE_REPLACEMENT.
  const currentLayerKey = wfConfig.steps?.[sub.currentStep - 1]?.layerKey;
  const currentLayerGroup = (DB.submissionApprovalGroups || []).find(g => g.id === currentLayerKey);
  const isFinalStep = sub.currentStep === wfConfig.steps?.length;
  const currentStepLabel = wfConfig.steps?.[sub.currentStep - 1]?.name || `Bước ${sub.currentStep}`;
  const currentStepActionLabel = resolveStepActionLabel(wfConfig, sub.currentStep);

  const actionBtns = document.getElementById('subModalActionBtns');
  if (sub.pendingFileProposal) {
    // Đang có đề xuất thay thế tệp CHỜ người trình xác nhận (RESOLVE_FILE_PROPOSAL) — hồ sơ "treo",
    // không ai được Duyệt/Từ chối/Yêu cầu bổ sung thêm lúc này (khớp guard ở server).
    // LỐI THOÁT cho hồ sơ bị khoá cứng (LỖI ĐÃ VÁ, đợt audit chuyên sâu cụm Văn Bản Trình/...): nếu
    // người trình nghỉ việc/khoá tài khoản/đi vắng dài ngày thì KHÔNG ai gỡ được đề xuất này (chỉ
    // item.creator mới RESOLVE được) -> tờ trình kẹt vĩnh viễn. Admin hoặc CHÍNH người đã đề xuất được
    // huỷ đề xuất để giải phóng hồ sơ — khớp gate CANCEL_FILE_PROPOSAL ở lib/workflowEngine.js.
    const canCancelProposal = !!(currentUser.perms?.admin || sub.pendingFileProposal.proposedBy === currentUser.username);
    actionBtns.innerHTML = `<span class="text-amber-600 italic text-xs font-semibold">⏳ Đang chờ người trình (${escapeHtml(sub.creatorName)}) xác nhận đề xuất thay thế tờ trình của ${escapeHtml(sub.pendingFileProposal.proposedByName)} (${escapeHtml(sub.pendingFileProposal.proposedAt)}).</span>`
      + (canCancelProposal
        ? `<button data-op="confirmCancelFileProposal" data-arg0="${sub.id}" class="ml-2 bg-gray-600 text-white px-3 py-1.5 rounded font-bold hover:bg-gray-700 text-xs" title="Gỡ đề xuất thay thế đang treo để tờ trình quay lại xử lý bình thường ở bước hiện tại">🚫 Huỷ Đề Xuất Thay Thế</button>`
        : '');
  } else if (canApprove) {
    const boSungBtnHTML = (currentLayerGroup?.allowFileReplacementProposal || isFinalStep)
      ? `<button data-op="openTroLyThuKyBoSungChoice" data-arg0="${sub.id}" data-arg1="${escapeHtml(currentStepLabel)}" class="bg-amber-500 text-white px-4 py-1.5 rounded font-bold hover:bg-amber-600 text-xs" title="${escapeHtml(currentStepLabel)}: có thể gửi bình luận bổ sung như cũ, hoặc đề xuất thay thế toàn bộ tệp tờ trình">🔄 Yêu Cầu Bổ Sung</button>`
      : `<button data-op="confirmProcessSubmission" data-arg0="REQUEST_CHANGES" class="bg-amber-500 text-white px-4 py-1.5 rounded font-bold hover:bg-amber-600 text-xs" title="Đưa hồ sơ về NHÁP để người trình sửa lại TOÀN BỘ nội dung + tệp rồi gửi lại từ bước 1">🔄 Yêu Cầu Bổ Sung</button>`;
    actionBtns.innerHTML = `
      <button data-op="confirmProcessSubmission" data-arg0="REJECT" class="bg-red-600 text-white px-4 py-1.5 rounded font-bold hover:bg-red-700 text-xs">❌ Từ Chối / Trả Về</button>
      ${boSungBtnHTML}
      <button data-op="confirmProcessSubmission" data-arg0="APPROVE" class="bg-green-600 text-white px-5 py-1.5 rounded font-bold hover:bg-green-700 text-xs">✅ ${escapeHtml(currentStepActionLabel)} & Chuyển Bước</button>
    `;
  } else {
    actionBtns.innerHTML = `<span class="text-gray-500 italic text-xs">Bạn chỉ có quyền xem thông tin tờ trình này.</span>`;
  }

  document.getElementById('submissionProcessModal').classList.remove('hidden');
}

// ===== Nhóm được cấp cờ allowFileReplacementProposal (+ bước phê duyệt cuối cùng, v15.8) — đề xuất
// thay thế toàn bộ tệp tờ trình (thay vì chỉ bình luận bổ sung) =====
// Hiện ở nhóm được admin cấp cờ "Cho phép đề xuất thay thế file" HOẶC ở ĐÚNG bước phê duyệt cuối cùng
// của quy trình (xem openProcessSubmissionModal() ở trên + gate tương ứng
// lib/workflowEngine.js PROPOSE_FILE_REPLACEMENT). stepLabel — tên bước hiện tại (VD "Bộ Phận Trợ Lý/
// Thư Ký"/"Tổng Giám Đốc"/"Phó Tổng Giám Đốc"..., LUÔN được truyền từ openProcessSubmissionModal, đọc
// động từ tên nhóm admin đã đặt — không còn hardcode "Trợ Lý/Thư Ký"). Dùng chung khung
// showConfirmModal() nhưng đặt 2 nút lựa chọn NGAY TRONG bodyHTML (thay vì nút Đồng Ý/Hủy mặc định của
// modal) — vì "Hủy" ở đây phải TỰ THỰC HIỆN luồng REQUEST_CHANGES cũ (đóng modal này rồi gọi
// confirmProcessSubmission('REQUEST_CHANGES'), dùng lại ô Ý kiến chỉ đạo có sẵn ở modal Bút Phê phía
// sau) chứ không đơn thuần đóng modal như nút "Hủy" mặc định.
function openTroLyThuKyBoSungChoice(subId, stepLabel) {
  const label = stepLabel || 'bước hiện tại';
  showConfirmModal({
    title: `🔄 Yêu Cầu Bổ Sung — ${label}`,
    bodyHTML: `
      <p class="mb-3">Người duyệt bước "${escapeHtml(label)}" có thể xử lý theo 1 trong 2 cách:</p>
      <div class="flex flex-col gap-2">
        <button type="button" data-op-seq="closeGenericConfirmModal()|openTroLyThuKyProposeFileForm(${subId})" class="w-full text-left border border-blue-300 bg-blue-50 hover:bg-blue-100 rounded p-2">
          <div class="font-bold text-blue-800">📤 Đồng Ý — Thay Thế Toàn Bộ Tờ Trình</div>
          <div class="text-gray-600 font-normal mt-0.5">Tải lên 1 tệp thay thế hoàn toàn tờ trình cũ, gửi cho người trình xác nhận trước khi tiếp tục quy trình.</div>
        </button>
        <button type="button" data-op-seq="closeGenericConfirmModal()|confirmProcessSubmission(REQUEST_CHANGES)" class="w-full text-left border border-gray-300 bg-gray-50 hover:bg-gray-100 rounded p-2">
          <div class="font-bold text-gray-700">💬 Hủy — Gửi Bình Luận Bổ Sung (Theo Luồng Cũ)</div>
          <div class="text-gray-600 font-normal mt-0.5">Đưa tờ trình về NHÁP theo đúng ô Ý kiến chỉ đạo đã nhập, để người trình tự sửa lại toàn bộ nội dung + tệp rồi gửi lại từ bước 1.</div>
        </button>
      </div>
    `,
    confirmLabel: 'Đóng'
  });
}

function openTroLyThuKyProposeFileForm(subId) {
  // Nút gửi đặt NGAY TRONG bodyHTML (giống openResolveFileProposalModal() bên dưới) thay vì dùng
  // confirmLabel/onConfirm — nút OK mặc định của genericConfirmModal (runConfirmedAction()) LUÔN ẩn
  // modal TRƯỚC khi gọi callback, nên nếu confirmTroLyThuKyProposeFile() tự chặn thiếu tệp, modal đã
  // biến mất trước khi người dùng kịp thấy lỗi và chọn lại tệp — phát hiện qua kiểm thử giao diện thật.
  showConfirmModal({
    title: '📤 Thay Thế Toàn Bộ Tờ Trình',
    bodyHTML: `
      <div class="space-y-3 text-xs">
        <div>
          <label class="block font-semibold mb-1">Tệp thay thế (bắt buộc)</label>
          <input type="file" id="tltkProposeFile" accept=".pdf,.docx,.xlsx" class="w-full border p-1 bg-white rounded">
        </div>
        <div>
          <label class="block font-semibold mb-1">Ghi chú (không bắt buộc)</label>
          <textarea id="tltkProposeNote" class="w-full border p-2 rounded h-16" placeholder="Ghi chú cho người trình về nội dung đã thay đổi..."></textarea>
        </div>
        <p class="text-gray-500 italic">Tệp này sẽ thay thế HOÀN TOÀN tệp tờ trình hiện tại, chỉ có hiệu lực sau khi người trình xác nhận đồng ý.</p>
        <button type="button" data-op="confirmTroLyThuKyProposeFile" data-arg0="${subId}" class="w-full bg-blue-600 text-white rounded p-2 font-bold hover:bg-blue-700">📤 Gửi Đề Xuất Cho Người Trình</button>
      </div>
    `,
    confirmLabel: 'Đóng'
  });
}

async function confirmTroLyThuKyProposeFile(subId) {
  const fileInput = document.getElementById('tltkProposeFile');
  const note = document.getElementById('tltkProposeNote').value.trim();
  if (!fileInput.files || !fileInput.files[0]) return alert('Vui lòng chọn tệp thay thế tờ trình!');

  let uploaded;
  try {
    uploaded = await uploadFileToServer(fileInput.files[0], 'submission');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  let result;
  try {
    result = await callWorkflowAction('submissions', subId, 'propose-file-replacement', {
      comment: note,
      extraFields: { fileUrl: uploaded.fileUrl, fileName: uploaded.fileName, fileType: uploaded.fileType }
    });
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const updatedSub = result.item;
  const idx = DB.submissions.findIndex(s => s.id === subId);
  if (idx !== -1) DB.submissions[idx] = updatedSub;

  // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Văn Bản Trình/…", mức Thấp): nội dung email trước đây HARDCODE
  // "Bộ phận Trợ Lý/Thư Ký" — từ đợt "Nhóm Phê Duyệt Trình tự cấu hình" (10/2026), cờ
  // allowFileReplacementProposal gán được cho nhóm BẤT KỲ và còn mở thêm cho ĐÚNG bước phê duyệt cuối
  // cùng (TGĐ/PTGĐ/GĐ-PGĐ), nên email báo SAI người đề xuất. Modal trên màn hình đã dùng đúng
  // pendingFileProposal.proposedByName từ trước — chỉ email bị sót.
  const proposerName = updatedSub.pendingFileProposal?.proposedByName || currentUser.name;
  notifyUsersByEmail('SUBMISSION', 'NOTIFY_FILE_PROPOSAL', updatedSub.code, [updatedSub.creator],
    `[VPDT] Tờ trình ${updatedSub.code} có đề xuất thay thế tệp cần bạn xác nhận`,
    `${proposerName} đã đề xuất thay thế toàn bộ tệp tờ trình "${updatedSub.title}" (${updatedSub.code}). Vui lòng vào mục Văn Bản Trình để xem và xác nhận.`);

  logSystemAction('SUBMISSION', 'PROPOSE_FILE_REPLACEMENT', `Đề xuất thay thế tệp tờ trình [${updatedSub.code}]`, 'SUCCESS', updatedSub.code);
  alert('✅ Đã gửi đề xuất thay thế tờ trình cho người trình xác nhận!');
  closeGenericConfirmModal();
  closeProcessSubmissionModal();
  renderSubmissionReqs();
  refreshApprovalSurfaces();
}

// Phía NGƯỜI TRÌNH — xác nhận đề xuất thay thế tệp của Trợ Lý/Thư Ký (sub.pendingFileProposal).
// "Tôi Đồng Ý" (bắt buộc nêu lý do): áp tệp mới, gửi lại từ bước 1 (RESOLVE_FILE_PROPOSAL agree=true).
// "Tôi Không Đồng Ý": hồ sơ về NHÁP y hệt REQUEST_CHANGES, mở luôn openBosungEditModal() sẵn có để
// người trình tự tải tệp thay thế khác.
function openResolveFileProposalModal(subId) {
  const sub = DB.submissions.find(s => s.id === subId);
  if (!sub || !sub.pendingFileProposal) return;
  const p = sub.pendingFileProposal;
  showConfirmModal({
    title: '📄 Xác Nhận Thay Thế Tờ Trình',
    bodyHTML: `
      <div class="space-y-3 text-xs">
        <p>Bộ phận <b>${escapeHtml(p.proposedByName)}</b> đề xuất thay thế toàn bộ tệp tờ trình <b>${escapeHtml(sub.code)}</b> (${escapeHtml(p.proposedAt)}).</p>
        ${p.note ? `<div class="bg-amber-50 border border-amber-200 rounded p-2 italic">"${escapeHtml(p.note)}"</div>` : ''}
        <div class="flex items-center justify-between gap-2 border rounded p-2 bg-gray-50">
          <span>📎 ${escapeHtml(p.fileName)}</span>
          <button type="button" data-op="viewFileProposalAttachment" data-arg0="${subId}" class="px-2 py-1 bg-blue-600 text-white rounded text-[11px] font-bold hover:bg-blue-700">👁️ Xem</button>
        </div>
        <div>
          <label class="block font-semibold mb-1">Lý do đồng ý (bắt buộc nếu chọn "Tôi Đồng Ý")</label>
          <textarea id="resolveFileProposalComment" class="w-full border p-2 rounded h-16" placeholder="Nhập lý do đồng ý thay thế nội dung tờ trình..."></textarea>
        </div>
        <div class="flex gap-2">
          <button type="button" data-op="confirmResolveFileProposalAgree" data-arg0="${subId}" class="flex-1 bg-green-600 text-white rounded p-2 font-bold hover:bg-green-700">✅ Tôi Đồng Ý</button>
          <button type="button" data-op="confirmResolveFileProposalDisagree" data-arg0="${subId}" class="flex-1 bg-gray-500 text-white rounded p-2 font-bold hover:bg-gray-600">✖️ Tôi Không Đồng Ý — Tự Tải Tệp Khác</button>
        </div>
      </div>
    `,
    confirmLabel: 'Đóng'
  });
}

function viewFileProposalAttachment(subId) {
  const sub = DB.submissions.find(s => s.id === subId);
  const p = sub?.pendingFileProposal;
  if (!p) return;
  openFileProtectedView({
    title: `📎 ${p.fileName} (Đề xuất thay thế — ${sub.code})`,
    sub: `Đề xuất bởi: ${p.proposedByName}`,
    footerInfo: `Đề xuất thay thế tờ trình: ${sub.title}`,
    docCode: sub.code,
    fileSrc: p.fileUrl, fileType: p.fileType, fileName: p.fileName
  });
}

// Wrapper CSP-safe cho 2 nút Đồng Ý/Không Đồng Ý — tránh truyền literal boolean "false" qua data-argN
// (cspCoerceArg() chỉ coerce được số nguyên, chuỗi "false" lại truthy trong JS), cùng mẫu
// untogglePrAggEntry() ở trên.
function confirmResolveFileProposalAgree(subId) { confirmResolveFileProposal(subId, true); }
function confirmResolveFileProposalDisagree(subId) { confirmResolveFileProposal(subId, false); }

async function confirmResolveFileProposal(subId, agree) {
  const comment = document.getElementById('resolveFileProposalComment').value.trim();
  if (agree && !comment) return alert('Vui lòng nhập lý do đồng ý thay thế tờ trình!');
  // Đọc đề xuất TRƯỚC khi gọi server — server xoá hẳn pendingFileProposal trong cùng lượt xử lý
  // (RESOLVE_FILE_PROPOSAL, lib/workflowEngine.js) nên bản ghi trả về không còn proposedBy/proposedByName.
  const proposalBefore = DB.submissions.find(s => s.id === subId)?.pendingFileProposal || null;

  let result;
  try {
    result = await callWorkflowAction('submissions', subId, 'resolve-file-proposal', { comment, extraFields: { agree } });
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const updatedSub = result.item;
  const idx = DB.submissions.findIndex(s => s.id === subId);
  if (idx !== -1) DB.submissions[idx] = updatedSub;

  closeGenericConfirmModal();
  logSystemAction('SUBMISSION', agree ? 'FILE_PROPOSAL_ACCEPTED' : 'FILE_PROPOSAL_DECLINED',
    `${agree ? 'Đồng ý' : 'Không đồng ý'} đề xuất thay thế tệp tờ trình [${updatedSub.code}]`, 'SUCCESS', updatedSub.code);

  if (agree) {
    notifyUsersByEmail('SUBMISSION', 'NOTIFY_FILE_PROPOSAL_ACCEPTED', updatedSub.code,
      (currentStepApproversFor(updatedSub) || []),
      `[VPDT] Tờ trình ${updatedSub.code} đã được thay thế nội dung và gửi lại`,
      `Tờ trình "${updatedSub.title}" (${updatedSub.code}) đã được thay thế nội dung theo đề xuất của ${proposalBefore?.proposedByName || 'người duyệt'} và gửi lại phê duyệt từ bước 1.`);
    alert('✅ Đã đồng ý thay thế — tờ trình đã gửi lại từ bước 1!');
    renderSubmissionReqs();
    refreshApprovalSurfaces();
  } else {
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Văn Bản Trình/…", mức Thấp): nhánh TỪ CHỐI trước đây chỉ
    // alert cho chính người trình, KHÔNG hề báo lại cho người đã đề xuất (trong khi nhánh ĐỒNG Ý ở trên
    // CÓ gửi email) — người đề xuất không biết đề xuất của mình bị từ chối, hồ sơ lại vừa rơi về NHÁP
    // nên cũng biến mất khỏi hàng chờ duyệt của họ.
    if (proposalBefore?.proposedBy) {
      notifyUsersByEmail('SUBMISSION', 'NOTIFY_FILE_PROPOSAL_DECLINED', updatedSub.code, [proposalBefore.proposedBy],
        `[VPDT] Đề xuất thay thế tệp tờ trình ${updatedSub.code} đã bị từ chối`,
        `Người trình (${updatedSub.creatorName}) KHÔNG đồng ý đề xuất thay thế tệp tờ trình "${updatedSub.title}" (${updatedSub.code}).`
        + (comment ? ` Lý do: ${comment}.` : '')
        + ' Tờ trình đã chuyển về NHÁP để người trình tự tải lên tệp thay thế khác rồi gửi lại phê duyệt từ bước 1.');
    }
    alert('Tờ trình đã chuyển về NHÁP — vui lòng tự tải lên tệp trình thay thế.');
    renderSubmissionReqs();
    openBosungEditModal('submissions', subId);
  }
}

// Huỷ/gỡ 1 đề xuất thay thế tệp đang TREO (admin hoặc chính người đã đề xuất) — giải phóng tờ trình bị
// khoá cứng khi người trình không còn xác nhận được (nghỉ việc/khoá tài khoản/đi vắng dài ngày). Hồ sơ
// giữ NGUYÊN bước duyệt hiện tại, chỉ xoá đề xuất — xem CANCEL_FILE_PROPOSAL ở lib/workflowEngine.js.
async function confirmCancelFileProposal(subId) {
  const sub = DB.submissions.find(s => s.id === subId);
  if (!sub || !sub.pendingFileProposal) return;
  if (!confirm(`Huỷ đề xuất thay thế tờ trình của ${sub.pendingFileProposal.proposedByName}?\nTờ trình sẽ quay lại xử lý bình thường ở bước hiện tại.`)) return;

  let result;
  try {
    result = await callWorkflowAction('submissions', subId, 'cancel-file-proposal', { comment: '' });
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const updatedSub = result.item;
  const idx = DB.submissions.findIndex(s => s.id === subId);
  if (idx !== -1) DB.submissions[idx] = updatedSub;

  logSystemAction('SUBMISSION', 'FILE_PROPOSAL_CANCELLED',
    `Huỷ đề xuất thay thế tệp tờ trình [${updatedSub.code}]`, 'SUCCESS', updatedSub.code);
  alert('✅ Đã huỷ đề xuất thay thế — tờ trình quay lại xử lý bình thường.');
  closeProcessSubmissionModal();
  renderSubmissionReqs();
  refreshApprovalSurfaces();
}

// Danh sách approver bước 1 của tờ trình (dùng để báo lại khi tờ trình gửi lại từ đầu sau khi đồng ý
// thay thế tệp) — cùng khuôn transition ADVANCED trong processSubmission() ở trên.
function currentStepApproversFor(sub) {
  const wf = resolveSubmissionWorkflow(sub);
  return wf.approvers ? (wf.approvers[1] || []) : [];
}

function closeProcessSubmissionModal() {
  document.getElementById('submissionProcessModal').classList.add('hidden');
  currentProcessingSubId = null;
}

// Cổng xác nhận Đồng Ý/Hủy trước khi thực hiện — xem showConfirmModal() trong index.html. Thứ tự:
// xác nhận ý định TRƯỚC, rồi mới tới withApprovalAuth() (xác thực lại mật khẩu/OTP nếu có cấu hình)
// SAU, rồi mới gọi API thật sự — processSubmission() vẫn tự kiểm tra lại (vd. bắt buộc nhập lý do
// từ chối) làm lớp an toàn thứ hai.
function confirmProcessSubmission(actionType) {
  const comment = document.getElementById('txtSubmissionComment').value.trim();
  if ((actionType === 'REJECT' || actionType === 'REQUEST_CHANGES') && !comment) {
    return alert(actionType === 'REJECT' ? 'Vui lòng nhập lý do từ chối vào ô Ý kiến chỉ đạo!' : 'Vui lòng nhập lý do cần bổ sung vào ô Ý kiến chỉ đạo!');
  }
  const isApprove = actionType === 'APPROVE';
  // Nhãn hành động của APPROVE ăn theo cấu hình riêng của ĐÚNG bước hiện tại (resolveStepActionLabel()).
  const sub = DB.submissions.find(s => s.id === currentProcessingSubId);
  const approveLabel = sub ? resolveStepActionLabel(resolveSubmissionWorkflow(sub), sub.currentStep) : 'Phê Duyệt';
  const titleMap = { APPROVE: `✅ Xác Nhận ${approveLabel}`, REJECT: '❌ Xác Nhận Từ Chối / Trả Về', REQUEST_CHANGES: '🔄 Xác Nhận Yêu Cầu Bổ Sung' };
  // APPROVAL_SIGN_SUFFIX (core.js) — gắn vào ĐÚNG nút bấm thật sự (labelMap.APPROVE).
  const labelMap = { APPROVE: approveLabel + APPROVAL_SIGN_SUFFIX, REJECT: 'Từ Chối', REQUEST_CHANGES: 'Yêu Cầu Bổ Sung' };
  // escapeHtml(approveLabel) — approveLabel đọc từ actionLabel admin tự gõ (Nhãn Phê Duyệt, có thể chứa
  // ký tự HTML) — bodyHTML bên dưới gán qua .innerHTML (showConfirmModal()), PHẢI escape trước khi chèn
  // (title/confirmLabel dùng approveLabel gốc là AN TOÀN vì đi qua .innerText, không escape ở đó).
  const actionTextMap = { APPROVE: `${escapeHtml(approveLabel.toLowerCase())} và chuyển bước`, REJECT: 'từ chối / trả về', REQUEST_CHANGES: 'yêu cầu bổ sung (đưa tờ trình về nháp để người trình sửa lại toàn bộ nội dung + tệp rồi trình lại)' };
  showConfirmModal({
    title: titleMap[actionType],
    bodyHTML: `<p>Bạn có chắc chắn muốn <b>${actionTextMap[actionType]}</b> tờ trình này?</p>${comment ? `<p class="mt-2 italic text-gray-600">Ý kiến chỉ đạo: "${escapeHtml(comment)}"</p>` : ''}`,
    confirmLabel: labelMap[actionType],
    onConfirm: () => {
      if (isApprove) withApprovalAuth(() => processSubmission('APPROVE'));
      else processSubmission(actionType);
    }
  });
}

async function processSubmission(actionType) {
  if (!currentProcessingSubId) return;
  const sub = DB.submissions.find(s => s.id === currentProcessingSubId);
  if (!sub) return;

  const comment = document.getElementById('txtSubmissionComment').value.trim();
  if ((actionType === 'REJECT' || actionType === 'REQUEST_CHANGES') && !comment) {
    return alert(actionType === 'REJECT' ? 'Vui lòng nhập lý do từ chối vào ô Ý kiến chỉ đạo!' : 'Vui lòng nhập lý do cần bổ sung vào ô Ý kiến chỉ đạo!');
  }

  const actionUrlMap = { APPROVE: 'approve', REJECT: 'reject', REQUEST_CHANGES: 'request-changes' };
  let result;
  try {
    result = await callWorkflowAction('submissions', sub.id, actionUrlMap[actionType], { comment });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const updatedSub = result.item;
  const transition = result.transition;
  const idx = DB.submissions.findIndex(s => s.id === sub.id);
  if (idx !== -1) DB.submissions[idx] = updatedSub;

  let msg = '✅ Đã cập nhật trạng thái tờ trình!';

  if (transition.type === 'REQUEST_CHANGES') {
    notifyUsersByEmail('SUBMISSION', 'NOTIFY_REQUEST_CHANGES', updatedSub.code, [updatedSub.creator],
      `[VPDT] Tờ trình ${updatedSub.code} cần bổ sung/chỉnh sửa`,
      `Tờ trình "${updatedSub.title}" (${updatedSub.code}) của bạn cần được sửa lại. Vui lòng vào mục Văn Bản Trình để sửa và gửi lại.`,
      comment);
    msg = '✅ Đã yêu cầu bổ sung — hồ sơ đã chuyển về NHÁP để người trình sửa lại!';
  } else if (transition.type === 'REJECTED') {
    notifyUsersByEmail('SUBMISSION', 'NOTIFY_REJECTED', updatedSub.code, [updatedSub.creator],
      `[VPDT] Tờ trình ${updatedSub.code} bị từ chối`,
      `Tờ trình "${updatedSub.title}" (${updatedSub.code}) của bạn đã bị từ chối/trả về.`,
      comment);
  } else if (transition.type === 'ADVANCED') {
    msg = getStepAdvanceMessage(transition.stepApprovers);
    if (transition.nextApprovers.length) {
      notifyUsersByEmail('SUBMISSION', 'NOTIFY_APPROVAL_NEEDED', updatedSub.code, transition.nextApprovers,
        `[VPDT] Tờ trình ${updatedSub.code} cần bạn phê duyệt`,
        buildApprovalNeededEmailBody({
          ticketType: 'Văn Bản Trình', ticketNumber: updatedSub.code, summary: updatedSub.title,
          creatorName: updatedSub.creatorName, creatorDept: updatedSub.dept, createdAt: updatedSub.createdAt,
          stepName: transition.nextStepName, deadline: updatedSub.desiredApprovalDate, urgency: updatedSub.priority,
          previousStepNote: comment
        }));
    }
  } else if (transition.type === 'COMPLETED') {
    msg = '✅ Phê duyệt tờ trình thành công (đã ký điện tử)!';
    notifyUsersByEmail('SUBMISSION', 'NOTIFY_APPROVED', updatedSub.code, [updatedSub.creator],
      `[VPDT] Tờ trình ${updatedSub.code} đã được phê duyệt`,
      `Tờ trình "${updatedSub.title}" (${updatedSub.code}) của bạn đã được phê duyệt hoàn tất.`,
      comment);

    // TỰ ĐỘNG tạo Công việc theo dõi ngay khi có ý kiến chỉ đạo ở bước phê duyệt cuối cùng —
    // không cần bấm "📌 Giao việc" thủ công nữa. Chưa gán người nhận (theo yêu cầu), người
    // duyệt cuối (đang thực hiện) hoặc Admin sẽ gán người nhận sau trong module Công việc.
    // Server đã tự tạo sẵn (xem lib/recordActions.js buildTaskFromSubmissionComment(), gọi từ
    // routes/workflow.js ngay khi xác nhận transition COMPLETED) — ở đây chỉ áp kết quả trả về vào
    // DB.tasks cục bộ, KHÔNG tự tạo việc ở client nữa (tránh giả mạo assignedBy/id... như các luồng
    // tạo việc tự động khác đã sửa).
    if (result.createdTask) {
      DB.tasks.unshift(result.createdTask);
      logSystemAction('TASK', 'CREATE_TASK', `Tự động tạo công việc theo dõi chỉ đạo từ Văn bản trình [${updatedSub.code}] (chưa gán người nhận)`, 'SUCCESS', updatedSub.code);
    }
  } else if (transition.type === 'PARTIAL_APPROVE') {
    msg = '✅ Đã ghi nhận phê duyệt của bạn (đã ký điện tử) — đang chờ các đồng phê duyệt còn lại ở bước này.';
  }

  logSystemAction('SUBMISSION', `PROCESS_${actionType}`, `Xử lý tờ trình [${updatedSub.code}]: ${actionType}`, 'SUCCESS', updatedSub.code);
  showApprovalToast(msg);
  closeProcessSubmissionModal();
  renderSubmissionReqs();
  refreshApprovalSurfaces();
}

// "XIN Ý KIẾN" — kênh tham khảo song song (nhóm có blocking:false trong DB.submissionApprovalGroups,
// xem getSubmissionApprovalLayers() ở core.js), KHÔNG gắn với bước duyệt nào nên hiện bất kể tờ trình
// đang ở bước/trạng thái nào, KHÔNG có nút Duyệt/Từ
// chối — chỉ 1 ô nhập ý kiến cho đúng người có tên trong opinionRequestees của hồ sơ này.
function renderSubModalOpinions(sub) {
  const container = document.getElementById('subModalOpinions');
  if (!container) return;
  const requestees = sub.opinionRequestees || [];
  if (requestees.length === 0) { container.innerHTML = ''; return; }

  const responses = sub.opinionResponses || [];
  const isRequestee = requestees.includes(currentUser.username);
  const myResponse = responses.find(r => r.username === currentUser.username);

  const rows = requestees.map(username => {
    const u = DB.users.find(x => x.username === username);
    const label = u ? `${u.name} (${u.username})` : username;
    const resp = responses.find(r => r.username === username);
    return resp
      ? `<div class="bg-purple-50 border border-purple-200 p-2 rounded text-xs space-y-1">
          <div class="flex justify-between font-semibold text-gray-700">
            <span>${escapeHtml(label)}</span>
            <span class="text-gray-400 font-normal">${escapeHtml(resp.respondedAt)}</span>
          </div>
          <div class="text-gray-800 italic">"${escapeHtml(resp.comment)}"</div>
        </div>`
      : `<div class="bg-purple-50 border border-purple-200 p-2 rounded text-xs flex justify-between items-center">
          <span class="font-semibold text-gray-700">${escapeHtml(label)}</span>
          <span class="text-amber-600 italic">⏳ Chưa cho ý kiến</span>
        </div>`;
  }).join('');

  const myInputBlock = isRequestee
    ? `<div class="flex gap-1 mt-2">
        <input type="text" id="subOpinionInput" placeholder="Nhập ý kiến tham khảo của bạn..." value="${escapeHtml(myResponse?.comment || '')}" class="flex-1 border p-1 rounded text-xs">
        <button data-op="giveSubmissionOpinion" class="bg-purple-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-purple-700">${myResponse ? 'Cập Nhật' : 'Gửi'}</button>
      </div>`
    : '';

  container.innerHTML = `
    <div>
      <h4 class="font-bold text-purple-700 mb-2">💬 Ý Kiến Tham Khảo (Xin Ý Kiến)</h4>
      <div class="space-y-1.5">${rows}</div>
      ${myInputBlock}
    </div>
  `;
}

// Cảnh báo (không chặn) cho người phê duyệt ở 1 bước nằm SAU "Xin ý kiến" trong thứ tự chuẩn (hiện
// là Ban Giám Đốc/Ban Tổng Giám Đốc và Tổng Giám Đốc/Chủ Tịch) khi tờ trình có xin ý kiến nhưng còn
// người CHƯA phản hồi — chỉ mang tính thông báo, người duyệt vẫn bấm Duyệt/Từ chối bình thường được
// (xem yêu cầu: "đưa cảnh báo... để yêu cầu bổ sung ý kiến hoặc có thể phê duyệt luôn"). Tờ trình cũ
// (bước không có layerKey do tạo trước khi có tính năng này) không bao giờ hiện cảnh báo — an toàn.
function renderSubModalOpinionWarning(sub, wfConfig) {
  const container = document.getElementById('subModalOpinionWarning');
  if (!container) return;
  container.innerHTML = '';

  const requestees = sub.opinionRequestees || [];
  if (requestees.length === 0) return;

  const currentStepDef = (wfConfig.steps || []).find(s => s.order === sub.currentStep);
  if (!currentStepDef || !isSubmissionLayerAfterOpinion(currentStepDef.layerKey)) return;

  const responses = sub.opinionResponses || [];
  const respondedUsernames = new Set(responses.map(r => r.username));
  const pending = requestees.filter(u => !respondedUsernames.has(u));
  if (pending.length === 0) return;

  const pendingNames = pending.map(username => {
    const u = DB.users.find(x => x.username === username);
    return u ? u.name : username;
  }).join(', ');

  container.innerHTML = `
    <div class="bg-amber-50 border border-amber-300 text-amber-800 rounded p-2.5 text-xs">
      ⚠️ Còn <b>${pending.length}/${requestees.length}</b> người được xin ý kiến CHƯA phản hồi:
      <b>${escapeHtml(pendingNames)}</b>. Bạn có thể liên hệ để bổ sung ý kiến trước, hoặc vẫn phê duyệt/từ chối ngay ở bước này.
    </div>
  `;
}

// "Chuyển Tiếp Xin Ý Kiến" (forwardThreads[]) — tự xác định lại canForwardRoot NGAY TẠI ĐÂY (không
// nhận tham số từ openProcessSubmissionModal()) để hàm tự đứng độc lập, gọi lại được từ
// refreshForwardHostUI() (core.js) sau mỗi forward/forward-reply thành công mà không cần biết lại
// wfConfig/canApprove từ nơi gọi — mirror ĐÚNG khuôn canApprove ở openProcessSubmissionModal().
function renderSubModalForward(sub) {
  const container = document.getElementById('subModalForward');
  if (!container) return;
  const wfConfig = resolveSubmissionWorkflow(sub);
  const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, sub.currentStep);
  const canForwardRoot = (sub.status === 'PENDING') && canApproveStep(currentUser, currentStepApprovers, sub.history, sub.currentStep);
  // Gia Hạn Ngày Mong Muốn Phê Duyệt (11/2026) — khối SIBLING riêng, KHÔNG sửa renderForwardBranchHTML()
  // dùng chung (giữ nguyên hàm đó cho mọi nơi gọi khác) — canForwardRoot ĐÚNG NGHĨA "đang là người phê
  // duyệt bước hiện tại" nên dùng lại luôn làm điều kiện Gia Hạn trực tiếp (xem core.js::
  // renderApprovalExtensionBlock()).
  container.innerHTML = renderForwardBranchHTML('submissions', sub, sub.currentStep, canForwardRoot)
    + renderApprovalExtensionBlock('submissions', sub, canForwardRoot);
}

async function giveSubmissionOpinion() {
  if (!currentProcessingSubId) return;
  const sub = DB.submissions.find(s => s.id === currentProcessingSubId);
  if (!sub) return;

  const input = document.getElementById('subOpinionInput');
  const comment = (input?.value || '').trim();
  if (!comment) return alert('Vui lòng nhập ý kiến!');

  let result;
  try {
    const res = await fetch(`/api/workflow/submissions/${sub.id}/give-opinion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment })
    });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
    result = body;
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const updatedSub = result.item;
  const idx = DB.submissions.findIndex(s => s.id === sub.id);
  if (idx !== -1) DB.submissions[idx] = updatedSub;

  logSystemAction('SUBMISSION', 'GIVE_OPINION', `Cho ý kiến tham khảo tờ trình [${updatedSub.code}]: ${comment}`, 'SUCCESS', updatedSub.code);
  alert('✅ Đã gửi ý kiến tham khảo!');
  renderSubModalOpinions(updatedSub);
}

// Dựng HTML "Phiếu Phê Duyệt Văn Bản Trình" — ghép vào khung dùng chung buildApprovalSlipShellHTML()
// (định nghĩa ở module Đăng Ký Xe, các hàm function được hoisted nên gọi trước vị trí định nghĩa
// trong file vẫn hợp lệ). Bố cục tự thiết kế hợp lý cho văn bản trình nội bộ: thông tin trình +
// nội dung + trường mở rộng (nếu có) + khối chữ ký nhiều cấp theo đúng quy trình đã cấu hình.
function buildSubmissionApprovalSlipHTML(sub) {
  const wfConfig = resolveSubmissionWorkflow(sub);
  const signatureColumnsHTML = wfConfig.steps.map(step => buildApprovalSignatureColumnHTML(step, sub.history)).join('');

  let extraFieldsHTML = '';
  if (sub.customData && Object.keys(sub.customData).length > 0) {
    const rows = Object.keys(sub.customData).map(k => `<tr><td class="as-label">${escapeHtml(k)}:</td><td>${escapeHtml(sub.customData[k])}</td></tr>`).join('');
    extraFieldsHTML = `<div class="as-section-title">Thông Tin Bổ Sung</div><table class="as-field-table">${rows}</table>`;
  }

  const bodyHTML = `
    <table class="as-field-table">
      <tr><td class="as-label">Ngày trình:</td><td>${escapeHtml(sub.createdAt || '')}</td></tr>
      <tr><td class="as-label">Người trình:</td><td>${escapeHtml(sub.creatorName || '')}</td></tr>
      <tr><td class="as-label">Phòng ban:</td><td>${escapeHtml(sub.dept || '')}</td></tr>
      <tr><td class="as-label">Loại văn bản trình:</td><td>${escapeHtml(sub.type || '')}</td></tr>
      <tr><td class="as-label">Độ khẩn:</td><td>${escapeHtml(sub.priority || '')}</td></tr>
      <tr><td class="as-label">Tiêu đề:</td><td>${escapeHtml(sub.title || '')}</td></tr>
      <tr><td class="as-label">Nội dung chi tiết:</td><td>${escapeHtml(sub.content || '')}</td></tr>
      ${sub.fileName ? `<tr><td class="as-label">Tờ trình:</td><td>${escapeHtml(sub.fileName)}</td></tr>` : ''}
      ${sub.extraFiles && sub.extraFiles.length ? `<tr><td class="as-label">Tài liệu bổ sung:</td><td>${sub.extraFiles.map(ef => escapeHtml(ef.fileName || '')).join(', ')}</td></tr>` : ''}
    </table>
    ${extraFieldsHTML}
  `;

  return buildApprovalSlipShellHTML({
    formCode: 'Văn Bản Trình',
    title: 'Phiếu Phê Duyệt Văn Bản Trình',
    approvedNote: `✅ Đã phê duyệt hoàn tất trên Hệ thống Văn phòng điện tử — Mã: ${escapeHtml(sub.code)}`,
    bodyHTML,
    requesterRoleLabel: 'Người trình',
    requesterName: sub.creatorName,
    requesterUsername: sub.creator,
    requesterTime: `Trình lúc: ${escapeHtml(sub.createdAt || '')}`,
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập và phê duyệt điện tử trên Hệ thống Văn phòng điện tử (VPĐT) — không cần chữ ký tay/con dấu bản cứng. Thông tin phê duyệt có thể tra cứu lại trên hệ thống.'
  });
}

// Xem trước tệp đính kèm gốc của 1 văn bản trình/tờ trình (khác với Phiếu Phê Duyệt do hệ thống tự
// tạo — xem viewSubmissionApprovalSlip) — dùng chung Khung Xem Bảo Vệ với Tài liệu/Hợp đồng.
function viewSubmissionAttachment(subId) {
  const sub = DB.submissions.find(s => s.id === subId);
  if (!sub) return;
  const fileSrc = sub.fileUrl || sub.fileData;
  if (!fileSrc) return;

  openFileProtectedView({
    title: `📎 ${sub.fileName || sub.title} (${sub.code})`,
    sub: `Phòng ban: ${sub.dept} | Người trình: ${sub.creatorName}`,
    footerInfo: `Văn bản trình: ${sub.title}`,
    docCode: sub.code,
    fileSrc, fileType: sub.fileType, fileName: sub.fileName
  });
}

// Xem trước 1 tệp trong danh sách "Tài liệu bổ sung theo tờ trình" (sub.extraFiles[idx]) — cùng
// Khung Xem Bảo Vệ với tệp Tờ trình chính (viewSubmissionAttachment).
function viewSubmissionExtraFile(subId, idx) {
  const sub = DB.submissions.find(s => s.id === subId);
  if (!sub) return;
  const ef = (sub.extraFiles || [])[idx];
  if (!ef || !ef.fileUrl) return;

  openFileProtectedView({
    title: `📎 ${ef.fileName || sub.title} (${sub.code})`,
    sub: `Phòng ban: ${sub.dept} | Người trình: ${sub.creatorName}`,
    footerInfo: `Tài liệu bổ sung theo tờ trình: ${sub.title}`,
    docCode: sub.code,
    fileSrc: ef.fileUrl, fileType: ef.fileType, fileName: ef.fileName
  });
}

function viewSubmissionApprovalSlip(subId) {
  const sub = DB.submissions.find(s => s.id === subId);
  if (!sub) return;
  if (sub.status !== 'APPROVED') return alert('Chỉ xem được Phiếu Phê Duyệt sau khi văn bản trình đã được phê duyệt hoàn tất.');

  document.getElementById('viewModalTitle').innerText = `📜 Phiếu Phê Duyệt Văn Bản Trình (${sub.code})`;
  document.getElementById('viewModalSub').innerText = `Phòng ban: ${sub.dept} | Người trình: ${sub.creatorName}`;
  document.getElementById('viewModalFooterInfo').innerText = 'Trạng thái: Đã phê duyệt hoàn tất';

  document.getElementById('viewModalContent').innerHTML = buildSubmissionApprovalSlipHTML(sub);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

function downloadSubmissionApprovalSlip(subId) {
  const sub = DB.submissions.find(s => s.id === subId);
  if (!sub) return;
  if (sub.status !== 'APPROVED') return alert('Chỉ tải được Phiếu Phê Duyệt sau khi văn bản trình đã được phê duyệt hoàn tất.');

  const fullHtml = standaloneHtmlRestoreStyles(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Phiếu Phê Duyệt Văn Bản Trình - ${escapeHtml(sub.code)}</title><style>${APPROVAL_SLIP_CSS}</style></head><body>${buildSubmissionApprovalSlipHTML(sub)}</body></html>`);
  const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `PhieuPheDuyet_${sub.code}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

// ==========================================
// VĂN BẢN TRÌNH — QUY TRÌNH THEO LOẠI TỜ TRÌNH + LỚP PHÊ DUYỆT BỔ SUNG CỘNG THÊM — chuyển từ core.js
// về đúng module này (Hạ tầng: tách JS client, đợt 6): buildEffectiveSubmissionWorkflow()/
// buildSubmissionWorkflowPreviewHTML()/readSelectedSubmissionLayers()/previewSubmissionWorkflow() chỉ
// được module Văn Bản Trình gọi (đã rà toàn bộ public/js/*.js + index.html để xác nhận, không module
// nào khác đụng tới) — khác với getSubmissionDeptWorkflowConfig()/resolveSubmissionWorkflow() (vẫn ở
// core.js vì Dashboard/Approval Hub dùng chung). Thuần cơ học, không đổi 1 dòng logic — vẫn gọi
// getSubmissionDeptWorkflowConfig()/getSubmissionApprovalLevelRule()/getSubmissionApprovalLayers()/
// escapeHtml() ở core.js (nạp TRƯỚC module này) bình thường.
// ==========================================

// Dựng quy trình HIỆU LỰC cho 1 tờ trình MỚI (lúc tạo) = quy trình phòng ban (gốc, theo đúng loại) +
// các lớp phê duyệt bổ sung tuỳ chọn người trình đã tick, nối vào SAU theo đúng thứ tự do admin cấu
// hình (xem getSubmissionApprovalLayers() ở core.js). selectedLayerMembers: { layerKey: [username,...] }
// — CHỈ những người người trình đã chọn cụ thể cho lớp đó (trong số thành viên admin gán), KHÔNG phải
// cả nhóm — snapshot ngay lúc tạo nên sau này admin đổi thành viên nhóm không ảnh hưởng tới tờ trình
// đang xử lý dở. Server (lib/createValidation.js) tự dựng lại y hệt và xác minh lại từ DB, không tin
// kết quả này của client.
function buildEffectiveSubmissionWorkflow(type, dept, selectedLayerKeys, selectedLayerMembers, approvalLevel) {
  const baseConfig = getSubmissionDeptWorkflowConfig(type, dept);
  const baseWf = DB.workflows.find(w => w.id === baseConfig.workflowId) || { steps: [{ order: 1, name: 'Sếp duyệt' }] };

  const steps = baseWf.steps.map(s => ({ order: s.order, name: s.name, actionLabel: s.actionLabel || null }));
  const approvers = {};
  // resolveEffectiveStepApprovers() — chỉ để XEM TRƯỚC đúng người "Theo vị trí" hiện đang khớp (nếu
  // bước gốc theo phòng ban dùng chế độ đó); giá trị THẬT vẫn do server tự dựng lại lúc Trình (xem
  // buildEffectiveSubmissionWorkflowServer ở lib/createValidation.js).
  baseWf.steps.forEach(s => { approvers[s.order] = resolveEffectiveStepApprovers(baseConfig, s.order); });

  const rule = getSubmissionApprovalLevelRule(approvalLevel);
  const opinionRequestees = [];
  (selectedLayerKeys || []).forEach(layerKey => {
    const layer = getSubmissionApprovalLayers().find(l => l.key === layerKey);
    if (!layer) return;
    const groupMembers = (DB.submissionApprovalGroups || []).find(g => g.id === layerKey)?.members || [];
    // Lớp bị khoá bắt buộc theo cấp phê duyệt (vd. TGD, Trợ Lý/Thư Ký ở cấp TGD) chỉ có 1 người trong
    // nhóm -> dùng thẳng người đó (không có card chọn, xem renderSubmissionApprovalLayerCheckboxes());
    // nhiều người -> dùng đúng người đã chọn ở card riêng.
    const chosen = (rule.locked.includes(layerKey) && groupMembers.length <= 1)
      ? [...groupMembers]
      : [...(selectedLayerMembers?.[layerKey] || [])];
    if (layer.blocking) {
      const stepOrder = steps.length + 1;
      // layerKey: ghi lại lớp gốc sinh ra bước này — dùng để biết bước này có nằm SAU "Xin ý kiến"
      // trong thứ tự chuẩn hay không (xem isSubmissionLayerAfterOpinion() + openProcessSubmissionModal()).
      steps.push({ order: stepOrder, name: layer.label, layerKey: layer.key, actionLabel: layer.actionLabel || null });
      approvers[stepOrder] = chosen;
    } else {
      // XIN_Y_KIEN: không phải bước duyệt — chỉ cosmetic ở client, giá trị THẬT do server tự dựng lại
      // và ghi đè (xem buildEffectiveSubmissionWorkflowServer trong lib/createValidation.js).
      opinionRequestees.push(...chosen);
    }
  });

  return { steps, approvers, opinionRequestees: [...new Set(opinionRequestees)] };
}

// Dựng HTML xem trước quy trình (danh sách bước + người duyệt từng bước + ai được xin ý kiến) từ
// đúng trạng thái form hiện tại — dùng chung cho nút "Xem quy trình" (previewSubmissionWorkflow()) và
// hộp thoại xác nhận trước khi Trình (xem submitSubmissionReq()). CHỈ MANG TÍNH THAM KHẢO cho người
// trình tự kiểm tra lại — quy trình THẬT SỰ vẫn do server tự dựng lại và xác minh khi trình (khớp
// buildEffectiveSubmissionWorkflowServer() trong lib/createValidation.js).
function buildSubmissionWorkflowPreviewHTML(type, dept, selectedLayerKeys, selectedLayerMembers, approvalLevel) {
  if (!type || !dept) {
    return '<div class="text-amber-600 italic">Vui lòng chọn Phòng Ban Trình và Loại Tờ Trình để xem quy trình.</div>';
  }
  const userLabel = (username) => {
    const u = DB.users.find(x => x.username === username);
    return escapeHtml(u ? u.name : username);
  };
  const wf = buildEffectiveSubmissionWorkflow(type, dept, selectedLayerKeys, selectedLayerMembers, approvalLevel);
  const stepsHTML = wf.steps.map(s => {
    const names = (wf.approvers[s.order] || []).map(userLabel).join(', ') ||
      '<span class="text-amber-600 italic">(chưa có người duyệt — kiểm tra lại cấu hình quy trình phòng ban)</span>';
    return `
      <div class="bg-slate-50 border rounded p-2 mb-1.5">
        <div class="font-bold text-gray-800">Bước ${s.order}: ${escapeHtml(s.name)}</div>
        <div class="text-gray-600 mt-0.5">Người duyệt: ${names}</div>
      </div>`;
  }).join('');
  const opinionHTML = wf.opinionRequestees.length ? `
      <div class="bg-purple-50 border border-purple-200 rounded p-2 mt-1">
        <div class="font-bold text-purple-700">💬 Xin ý kiến tham khảo (không chặn quy trình)</div>
        <div class="text-gray-600 mt-0.5">${wf.opinionRequestees.map(userLabel).join(', ')}</div>
      </div>` : '';
  return `<div>${stepsHTML}${opinionHTML}</div>`;
}

// Đọc lại đúng lớp phê duyệt bổ sung + người đã chọn TỪ FORM HIỆN TẠI — dùng chung ở nhiều nơi
// (submitSubmissionReq(), previewSubmissionWorkflow()) để không lặp lại cùng 1 đoạn đọc DOM. Lớp bắt
// buộc (locked) có NHIỀU HƠN 1 người trong nhóm dùng <select> đơn (sub-layer-single-approver, xem
// renderLockedLayerSingleApproverCard() ở core.js) để chọn ĐÚNG 1 người — khác lớp tuỳ chọn (checkbox
// nhiều, class sub-layer-member).
function readSelectedSubmissionLayers() {
  const selectedLayerKeys = [...document.querySelectorAll('#subApprovalDropdownPanel input.sub-layer-toggle:checked')].map(cb => cb.value);
  const selectedLayerMembers = {};
  for (const layerKey of selectedLayerKeys) {
    const singleSelect = document.querySelector(`select.sub-layer-single-approver[data-layer="${layerKey}"]`);
    selectedLayerMembers[layerKey] = singleSelect
      ? (singleSelect.value ? [singleSelect.value] : [])
      : [...document.querySelectorAll(`input.sub-layer-member[data-layer="${layerKey}"]:checked`)].map(cb => cb.value);
  }
  return { selectedLayerKeys, selectedLayerMembers };
}

// Nút "🔍 Xem quy trình" cạnh nút Trình — cho người trình xem trước quy trình sẽ áp dụng dựa trên
// Phòng ban/Loại tờ trình/lớp bổ sung đã chọn NGAY LÚC NÀY trên form, trước khi thực sự bấm Trình.
function previewSubmissionWorkflow() {
  const dept = document.getElementById('subDept').value;
  const type = document.getElementById('subType').value;
  if (!dept || !type) return alert('Vui lòng chọn Phòng Ban Trình và Loại Tờ Trình trước khi xem quy trình!');
  const approvalLevel = document.getElementById('subApprovalLevel')?.value;
  const { selectedLayerKeys, selectedLayerMembers } = readSelectedSubmissionLayers();

  document.getElementById('viewModalTitle').innerText = '🔍 Xem Trước Quy Trình Phê Duyệt';
  document.getElementById('viewModalSub').innerText = `Phòng ban: ${dept} | Loại tờ trình: ${type}`;
  document.getElementById('viewModalFooterInfo').innerText = 'Chỉ mang tính tham khảo — quy trình thật sự do server xác minh lại khi bạn bấm Trình.';
  document.getElementById('viewModalContent').innerHTML = buildSubmissionWorkflowPreviewHTML(type, dept, selectedLayerKeys, selectedLayerMembers, approvalLevel);
  document.getElementById('viewDocModal').classList.remove('hidden');
}
