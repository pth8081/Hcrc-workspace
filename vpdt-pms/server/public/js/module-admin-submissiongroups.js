// ==========================================
// NHÓM PHÊ DUYỆT TRÌNH (Văn Bản Trình) + NHÓM PHÊ DUYỆT HĐ (Hợp Đồng) — đợt "Nhóm Phê Duyệt Trình tự
// cấu hình" (10/2026): TRƯỚC ĐÂY mỗi bên là 7/4 nhóm CỐ ĐỊNH trong code (SUBMISSION_APPROVAL_LAYERS/
// CONTRACT_APPROVAL_LAYERS), admin chỉ gán được thành viên, không đổi tên/thêm/xoá nhóm được. NAY dữ
// liệu nhóm (DB.submissionApprovalGroups/DB.contractApprovalGroups, mảng {id,label,order,blocking?,
// singleApprover,allowFileReplacementProposal?,members,actionLabel?}) VÀ "Cấp Phê Duyệt Cuối Cùng" (DB.
// submissionApprovalLevels/DB.contractApprovalLevels, mảng {id,label,order,visibleGroupIds,
// lockedGroupIds,isSystemDefault?}) đều nằm trong AppData — admin tự đổi tên/thêm/xoá cả 2 ở đây, và
// đây chính là NGUỒN DỮ LIỆU trực tiếp cho trường "Phê duyệt"/"Cấp Phê Duyệt Cuối Cùng" ở form tạo Văn
// Bản Trình/Hợp Đồng (xem getSubmissionApprovalLayers()/getContractApprovalLayers()/
// getSubmissionApprovalLevels()/getContractApprovalLevels() ở core.js). `id` là khoá ỔN ĐỊNH — đổi
// `label` (tên hiển thị) không ảnh hưởng gì tới hồ sơ đã tạo trước đó (effectiveSteps/effectiveApprovers
// là snapshot bất biến, xem lib/createValidation.js). Server (routes/data.js -> lib/createValidation.js
// assertApprovalGroupsSingleApproverCaps()/resolveApprovalLevelRule()) là chốt xác minh THẬT — mọi kiểm
// tra ở đây chỉ là UX, không phải bảo mật.
// ==========================================
const APPROVAL_GROUPS_ADMIN_CONFIG = {
  submission: {
    groupsKey: 'submissionApprovalGroups', levelsKey: 'submissionApprovalLevels',
    groupsWrapId: 'submissionApprovalGroupsAdminWrap', levelsWrapId: 'submissionApprovalLevelsAdminWrap',
    hasBlocking: true, hasFileReplacement: true, logTag: 'SUBMISSION',
    groupIdPrefix: 'subgrp', levelIdPrefix: 'sublvl'
  },
  contract: {
    groupsKey: 'contractApprovalGroups', levelsKey: 'contractApprovalLevels',
    groupsWrapId: 'contractApprovalGroupsAdminWrap', levelsWrapId: 'contractApprovalLevelsAdminWrap',
    hasBlocking: false, hasFileReplacement: false, logTag: 'CONTRACT',
    groupIdPrefix: 'ctrgrp', levelIdPrefix: 'ctrlvl'
  }
};

// ===== "🖊️ Nhóm Phê Duyệt Cuối" (10/2026) — TÁCH RIÊNG hoàn toàn khỏi Văn Bản Trình/Hợp Đồng ở trên,
// dùng LẠI đúng engine renderApprovalGroupsTable()/renderApprovalLevelsTable() (moduleKind = 1 trong 10
// moduleKey dưới đây thay vì 'submission'/'contract'), nhưng CHIA SẺ 1 CẶP wrap div DUY NHẤT (chỉ 1
// trong 10 quy trình được xem/sửa tại 1 thời điểm, chọn qua dropdown — xem renderExtraApprovalAdminSection())
// thay vì render cứng 10 cặp bảng cùng lúc (đỡ tải cả 10 bảng khi chỉ xem 1). Nhãn hiển thị dropdown
// LẶP LẠI (không import) đúng `label` của từng entry tương ứng trong WF_MODULE_CONFIG
// (module-workflow.js) — đổi nhãn ở 1 bên nhớ đổi bên kia cho khớp.
const EXTRA_APPROVAL_MODULE_LABELS = {
  DOC: '📂 Tài Liệu', CAR: '🚗 Đăng Ký Xe', OFFICE_BUY: '🛒 Mua Bán VP', OFFICE_FIX: '🔧 Sửa Chữa VP',
  VPP: '🖇️ Văn Phòng Phẩm', PAYMENT: '💰 Thanh Toán',
  ITPRICE_RETAIL: '🏷️ Phê Duyệt Giá Bán Lẻ', ITPRICE_WHOLESALE: '🏪 Phê Duyệt Giá Bán Buôn',
  OPERATION_ORDER_STORE: '📦 Vận Hành - Đặt Hàng Tại Siêu Thị', OPERATION_ORDER_HO: '📦 Vận Hành - Đặt Hàng Tại HO'
};
Object.keys(EXTRA_APPROVAL_MODULE_LABELS).forEach(moduleKey => {
  APPROVAL_GROUPS_ADMIN_CONFIG[moduleKey] = {
    groupsKey: `extraApprovalGroups_${moduleKey}`, levelsKey: `extraApprovalLevels_${moduleKey}`,
    groupsWrapId: 'extraApprovalGroupsAdminWrap', levelsWrapId: 'extraApprovalLevelsAdminWrap',
    hasBlocking: false, hasFileReplacement: false, logTag: `EXTRA_APPROVAL_${moduleKey}`,
    groupIdPrefix: `exgrp_${moduleKey.toLowerCase()}`, levelIdPrefix: `exlvl_${moduleKey.toLowerCase()}`
  };
});

let activeExtraApprovalModuleKey = 'DOC';
function setExtraApprovalModuleKey(moduleKey) {
  activeExtraApprovalModuleKey = moduleKey;
  renderApprovalGroupsTable(moduleKey);
  renderApprovalLevelsTable(moduleKey);
}
// Gọi khi vào sub-tab (setAdvWorkflowSubTab(), module-hethong-tabs.js) — vẽ đúng quy trình đang chọn
// trong dropdown (mặc định 'DOC' lần đầu).
function renderExtraApprovalAdminSection() {
  const sel = document.getElementById('extraApprovalModuleKeySelect');
  if (sel && !sel.options.length) {
    sel.innerHTML = Object.entries(EXTRA_APPROVAL_MODULE_LABELS).map(([k, label]) => `<option value="${k}">${escapeHtml(label)}</option>`).join('');
    sel.value = activeExtraApprovalModuleKey;
  }
  renderApprovalGroupsTable(activeExtraApprovalModuleKey);
  renderApprovalLevelsTable(activeExtraApprovalModuleKey);
}

function approvalGroupsGenId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
}

// ===== Lưu CÓ CHỜ XÁC NHẬN + PHỤC HỒI (rollback) cho toàn bộ CRUD Nhóm/Cấp Phê Duyệt =====
// LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Hệ Thống/Admin/Cấu Hình", mức Cao): mọi hàm CRUD ở màn này
// trước đây gọi syncStorage() theo kiểu "bắn và quên" (không await, không kiểm kết quả) rồi báo
// "✅ Đã lưu..." + ghi log SUCCESS + vẽ lại bảng NGAY LẬP TỨC — nếu server từ chối sau đó (409 xung
// đột phiên bản, 400 do validate, 403 hết phiên) thì admin đã thấy thông báo thành công, nhật ký đã có
// dòng SUCCESS giả, và DB.* trong bộ nhớ trình duyệt vẫn giữ thay đổi CHƯA BAO GIỜ được lưu (hiển thị
// sai cho tới lần tải lại trang). Khuôn đúng đã có sẵn ở saveUser() (module này) và
// saveWorkflowParticipatingPositions() (module-admin-specialperm.js): chụp state -> sửa -> await ->
// phục hồi nếu thất bại -> CHỈ khi thành công mới alert/ghi log.
function snapshotApprovalAdminState(cfg) {
  return JSON.parse(JSON.stringify({
    [cfg.groupsKey]: DB[cfg.groupsKey] || [],
    [cfg.levelsKey]: DB[cfg.levelsKey] || []
  }));
}

async function syncApprovalAdminKey(moduleKind, key, snapshot) {
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026, phản ánh người dùng — nút "💾 Lưu Thành Viên" báo 409 giả):
  // hàm dùng CHUNG cho mọi thao tác Thêm/Xoá/Di chuyển/Lưu Thành Viên của CẢ 12 màn Nhóm/Cấp Phê Duyệt
  // (submission/contract + 10 EXTRA_APPROVAL_MODULE_LABELS) trước đây KHÔNG truyền baseline vào
  // syncStorage() — mọi 409 (kể cả vô hại) rơi thẳng vào alert chặn màn hình thay vì tự thử lưu lại.
  // snapshot[key] (đã chụp sẵn trước khi sửa, xem snapshotApprovalAdminState()) chính là baseline cần.
  const saved = await syncStorage(key, { baseline: snapshot[key] });
  if (!saved) {
    Object.entries(snapshot).forEach(([k, v]) => { DB[k] = v; });
    renderApprovalGroupsTable(moduleKind);
    renderApprovalLevelsTable(moduleKind);
  }
  return saved;
}

// Ô chọn ĐÚNG 1 người — dùng cho nhóm bật cờ "Chỉ 1 người" (singleApprover). 1 <select> đơn, KHÁC
// renderPeopleMultiSelect() (cho phép nhiều người). Vẫn hiện đúng người ĐÃ GÁN dù tài khoản đó vừa bị
// khoá (active:false) — cùng tinh thần renderPeopleMultiSelect() ("thành viên đã gán từ trước không bị
// ảnh hưởng").
// "Việc C" (11/2026): ứng viên lọc theo canBeApprover||admin (getApproverCandidateUsers(), cùng hàm dùng
// chung Ngân Sách/Hỗ Trợ IT đã có ở module-ngansach.js) thay vì MỌI user active — khớp đúng yêu cầu bảo
// mật cốt lõi "vẫn phải phân quyền người phê duyệt thì mới được duyệt" (xem lib/positionApprovers.js).
// getApproverCandidateUsers() tự giữ nguyên người ĐÃ GÁN (currentUsername) dù họ không còn canBeApprover,
// nên vẫn đúng tinh thần "thành viên đã gán từ trước không bị ảnh hưởng" như trước — không cần đoạn
// options.push(currentUser) thủ công nữa.
function renderSingleApproverSelect(pickerId, selectClass, currentUsername) {
  const el = document.getElementById(pickerId);
  if (!el) return;
  const options = getApproverCandidateUsers(currentUsername ? [currentUsername] : []);
  el.innerHTML = `
    <select class="${selectClass} w-full border p-1.5 rounded text-xs">
      <option value="">-- Chưa gán --</option>
      ${options.map(u => `<option value="${escapeHtml(u.username)}" ${u.username === currentUsername ? 'selected' : ''}>${escapeHtml(u.name)}${u.active === false ? ' (đã khoá)' : ''}</option>`).join('')}
    </select>
  `;
}

// ===== Bảng NHÓM PHÊ DUYỆT (groups) =====
function renderApprovalGroupsTable(moduleKind) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const wrap = document.getElementById(cfg.groupsWrapId);
  if (!wrap) return;
  const groups = (DB[cfg.groupsKey] || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const rowsHTML = groups.map((g, idx) => {
    const pickerId = `apgMemberPicker_${moduleKind}_${g.id}`;
    return `
      <tr class="border-b align-top">
        <td class="p-1.5 border text-center whitespace-nowrap">
          <div class="flex flex-col items-center gap-0.5">
            <button type="button" ${idx === 0 ? 'disabled' : ''} data-op="moveApprovalGroup" data-arg0="${moduleKind}" data-arg1="${escapeHtml(g.id)}" data-arg2="-1" class="text-gray-500 hover:text-gray-800 disabled:opacity-20 leading-none">▲</button>
            <span class="text-[10px] text-gray-400">${idx + 1}</span>
            <button type="button" ${idx === groups.length - 1 ? 'disabled' : ''} data-op="moveApprovalGroup" data-arg0="${moduleKind}" data-arg1="${escapeHtml(g.id)}" data-arg2="1" class="text-gray-500 hover:text-gray-800 disabled:opacity-20 leading-none">▼</button>
          </div>
        </td>
        <td class="p-1.5 border min-w-[140px]">
          <input type="text" value="${escapeHtml(g.label || '')}" data-op-change="renameApprovalGroup" data-arg0="${moduleKind}" data-arg1="${escapeHtml(g.id)}" data-arg-value="2" class="w-full border p-1 rounded text-[11px] font-semibold">
        </td>
        <td class="p-1.5 border min-w-[120px]">
          <input type="text" value="${escapeHtml(g.actionLabel || '')}" placeholder="Phê Duyệt" title="Chữ hiện trên nút bấm + chân ký khi hoàn tất bước này — VD: Xác Nhận, Thẩm Định, Kiểm Duyệt... Để trống = mặc định &quot;Phê Duyệt&quot;." data-op-change="updateApprovalGroupActionLabel" data-arg0="${moduleKind}" data-arg1="${escapeHtml(g.id)}" data-arg-value="2" class="w-full border p-1 rounded text-[11px]">
        </td>
        ${cfg.hasBlocking ? `
        <td class="p-1.5 border text-center">
          <input type="checkbox" ${g.blocking !== false ? 'checked' : ''} data-op-change="toggleApprovalGroupFlag" data-arg0="${moduleKind}" data-arg1="${escapeHtml(g.id)}" data-arg2="blocking" data-arg-el="3">
        </td>` : ''}
        <td class="p-1.5 border text-center">
          <input type="checkbox" ${g.singleApprover ? 'checked' : ''} data-op-change="toggleApprovalGroupFlag" data-arg0="${moduleKind}" data-arg1="${escapeHtml(g.id)}" data-arg2="singleApprover" data-arg-el="3">
        </td>
        ${cfg.hasFileReplacement ? `
        <td class="p-1.5 border text-center">
          <input type="checkbox" ${g.allowFileReplacementProposal ? 'checked' : ''} data-op-change="toggleApprovalGroupFlag" data-arg0="${moduleKind}" data-arg1="${escapeHtml(g.id)}" data-arg2="allowFileReplacementProposal" data-arg-el="3">
        </td>` : ''}
        <td class="p-1.5 border min-w-[220px]">
          <div id="${pickerId}"></div>
          <button type="button" data-op="saveApprovalGroupMembers" data-arg0="${moduleKind}" data-arg1="${escapeHtml(g.id)}" class="w-full mt-1 bg-rose-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-rose-700">💾 Lưu Thành Viên</button>
        </td>
        <td class="p-1.5 border text-center">
          <button type="button" data-op="deleteApprovalGroup" data-arg0="${moduleKind}" data-arg1="${escapeHtml(g.id)}" class="text-red-600 text-[11px] font-bold hover:underline">🗑 Xoá</button>
        </td>
      </tr>
    `;
  }).join('');

  const colCount = 5 + (cfg.hasBlocking ? 1 : 0) + (cfg.hasFileReplacement ? 1 : 0);
  wrap.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-[11px] border-collapse">
        <thead>
          <tr class="bg-slate-100 text-gray-600">
            <th class="p-1.5 border">Thứ Tự</th>
            <th class="p-1.5 border text-left">Tên Nhóm</th>
            <th class="p-1.5 border text-left" title="Chữ hiện trên nút bấm + chân ký khi hoàn tất bước của nhóm này (VD Xác Nhận/Thẩm Định), thay cho mặc định &quot;Phê Duyệt&quot; — cùng cơ chế nhãn hành động ở mục &quot;Quy Trình &amp; Phê Duyệt&quot;">Nhãn Phê Duyệt</th>
            ${cfg.hasBlocking ? '<th class="p-1.5 border" title="Nhóm KHÔNG chặn quy trình chỉ là kênh tham khảo song song (VD Xin ý kiến), không cộng thêm bước duyệt nào">Chặn Quy Trình?</th>' : ''}
            <th class="p-1.5 border" title="Nhóm chỉ được gán tối đa 1 thành viên">Chỉ 1 Người?</th>
            ${cfg.hasFileReplacement ? '<th class="p-1.5 border" title="Người duyệt ở bước của nhóm này có thêm lựa chọn đề xuất thay thế toàn bộ tệp tờ trình">Đề Xuất Thay File?</th>' : ''}
            <th class="p-1.5 border text-left">Thành Viên</th>
            <th class="p-1.5 border">Thao Tác</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHTML || `<tr><td colspan="${colCount}" class="p-3 text-center text-gray-400 italic">Chưa có nhóm nào — bấm "+ Thêm Nhóm" bên dưới.</td></tr>`}
        </tbody>
      </table>
    </div>
    <button type="button" data-op="addApprovalGroup" data-arg0="${moduleKind}" class="mt-2 bg-emerald-600 text-white px-3 py-1.5 rounded text-[11px] font-bold hover:bg-emerald-700">+ Thêm Nhóm</button>
  `;

  groups.forEach(g => {
    const pickerId = `apgMemberPicker_${moduleKind}_${g.id}`;
    if (g.singleApprover) {
      renderSingleApproverSelect(pickerId, 'apg-single-select', (g.members || [])[0] || '');
    } else {
      // Tài khoản đã khoá không hiện trong nguồn tìm-để-thêm-mới nữa — thành viên đã gán từ trước
      // (members) không bị ảnh hưởng, vẫn hiện đúng qua renderChips(). "Việc C" (11/2026): ứng viên lọc
      // theo canBeApprover||admin (getApproverCandidateUsers(), cùng lý do/hàm dùng chung đã áp cho
      // renderSingleApproverSelect() ngay trên) thay vì MỌI user active — server (routes/data.js ->
      // assertApprovalGroupsMembersCanBeApprover()) là chốt chặn THẬT, đây chỉ là UX đúng trước.
      renderPeopleMultiSelect(pickerId, getApproverCandidateUsers(g.members || []), g.members || [], '', {});
    }
  });
}

async function renameApprovalGroup(moduleKind, groupId, newLabel) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const group = (DB[cfg.groupsKey] || []).find(g => g.id === groupId);
  if (!group) return;
  const trimmed = String(newLabel || '').trim();
  if (!trimmed) { alert('Tên nhóm không được để trống!'); renderApprovalGroupsTable(moduleKind); return; }
  const snapshot = snapshotApprovalAdminState(cfg);
  group.label = trimmed;
  if (!await syncApprovalAdminKey(moduleKind, cfg.groupsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'RENAME_APPROVAL_GROUP', `Đổi tên nhóm phê duyệt [${groupId}] -> "${trimmed}"`, 'SUCCESS', groupId);
}

// Nhãn hành động RIÊNG cho bước do nhóm này sinh ra (VD "Xác Nhận"/"Thẩm Định") — cùng cơ chế/quy ước
// step.actionLabel đã dùng cho "🛠️ Định Nghĩa Các Mẫu Bước Phê Duyệt" (module-itsupport-tier.js): để
// trống = mặc định "Phê Duyệt" (resolveStepActionLabel(), core.js). Lan toả tự động tới nút bấm
// Duyệt/chân ký in của MỌI tờ trình/hợp đồng MỚI tạo từ nay có tick nhóm này (xem getSubmissionApprovalLayers()/
// getContractApprovalLayers() + buildEffectiveSubmissionWorkflow()/buildEffectiveContractApprovalWorkflow()
// ở core.js/module-vanbantrinh.js, và bản snapshot server ở lib/createValidation.js) — hồ sơ ĐÃ TẠO
// trước đó không đổi (effectiveSteps là snapshot bất biến, cùng khuôn đổi tên nhóm ở renameApprovalGroup()).
async function updateApprovalGroupActionLabel(moduleKind, groupId, newLabel) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const group = (DB[cfg.groupsKey] || []).find(g => g.id === groupId);
  if (!group) return;
  const trimmed = String(newLabel || '').trim();
  const snapshot = snapshotApprovalAdminState(cfg);
  group.actionLabel = trimmed || null;
  if (!await syncApprovalAdminKey(moduleKind, cfg.groupsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'UPDATE_APPROVAL_GROUP_ACTION_LABEL', `Đổi nhãn phê duyệt nhóm [${group.label}] -> "${trimmed || 'Phê Duyệt (mặc định)'}"`, 'SUCCESS', groupId);
}

// el = chính checkbox vừa đổi (data-arg-el) — đọc el.checked thay vì el.value (checkbox không dùng
// data-arg-value vì el.value luôn là "on", không phản ánh trạng thái tick).
async function toggleApprovalGroupFlag(moduleKind, groupId, flagName, el) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const group = (DB[cfg.groupsKey] || []).find(g => g.id === groupId);
  if (!group) return;
  // Chặn bật "Chỉ 1 người" khi nhóm đang có >1 thành viên — mirror ĐÚNG chốt chặn thật ở server
  // (lib/createValidation.js::assertApprovalGroupsSingleApproverCaps()), báo lỗi sớm ở UI thay vì để
  // request bị 400 sau khi bấm lưu.
  if (flagName === 'singleApprover' && el.checked && (group.members || []).length > 1) {
    alert(`⛔ Nhóm "${group.label}" hiện có ${group.members.length} thành viên — vui lòng bớt xuống còn tối đa 1 người (nút "💾 Lưu Thành Viên") trước khi bật "Chỉ 1 người".`);
    el.checked = false;
    return;
  }
  const snapshot = snapshotApprovalAdminState(cfg);
  group[flagName] = el.checked;
  if (!await syncApprovalAdminKey(moduleKind, cfg.groupsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'UPDATE_APPROVAL_GROUP_FLAG', `Đổi cờ "${flagName}" nhóm [${group.label}] = ${el.checked}`, 'SUCCESS', groupId);
  // Vẽ lại cả bảng — đổi "Chỉ 1 người" cần đổi LOẠI widget cột Thành Viên (select đơn <-> chọn nhiều).
  renderApprovalGroupsTable(moduleKind);
}

async function saveApprovalGroupMembers(moduleKind, groupId) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const group = (DB[cfg.groupsKey] || []).find(g => g.id === groupId);
  if (!group) return;
  const pickerId = `apgMemberPicker_${moduleKind}_${groupId}`;
  let members;
  if (group.singleApprover) {
    const select = document.querySelector(`#${pickerId} select`);
    members = select && select.value ? [select.value] : [];
  } else {
    // Container ID đã riêng theo đúng moduleKind+groupId (không dùng chung data-layer với form TẠO tờ
    // trình/hợp đồng như trước) — querySelectorAll trong ĐÚNG picker này là đủ, không cần scope thêm.
    members = [...document.querySelectorAll(`#${pickerId} input[type="checkbox"]`)].map(cb => cb.value);
  }
  const snapshot = snapshotApprovalAdminState(cfg);
  group.members = members;
  if (!await syncApprovalAdminKey(moduleKind, cfg.groupsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'SAVE_APPROVAL_GROUP', `Cập nhật thành viên nhóm [${group.label}]: ${members.length} người`, 'SUCCESS', groupId);
  alert(`✅ Đã lưu thành viên nhóm "${group.label}"!`);
}

// LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Hệ Thống/Admin/Cấu Hình", mức Cao): xoá 1 nhóm trước đây KHÔNG
// dọn id nhóm đó khỏi visibleGroupIds/lockedGroupIds của các "Cấp Phê Duyệt Cuối Cùng" — nếu nhóm vừa
// xoá đang được đặt BẮT BUỘC (locked) ở 1 cấp thì MỌI hồ sơ chọn cấp đó bị server từ chối VĨNH VIỄN
// ("Thiếu nhóm phê duyệt bắt buộc...", xem buildEffectiveSubmissionWorkflowServer() ở
// lib/createValidation.js) trong khi form tạo hồ sơ không còn render nổi checkbox của nhóm đã xoá để
// tick lại -> khoá cứng việc tạo hồ sơ ở cấp đó, không có đường lùi qua giao diện. Hộp thoại xác nhận
// cũ còn khẳng định SAI rằng "cấp đó sẽ tự bỏ qua nhóm này" (không hề có cơ chế nào làm việc đó). Nay
// dọn ngay ở client, nêu rõ ảnh hưởng trong hộp thoại xác nhận, và server cũng TỰ dọn lại trong cùng
// request ghi nhóm (xem syncApprovalLevelsWithGroupsChange() ở routes/data.js) để 1 request tự soạn
// cũng không tạo ra được tham chiếu treo.
async function deleteApprovalGroup(moduleKind, groupId) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const group = (DB[cfg.groupsKey] || []).find(g => g.id === groupId);
  if (!group) return;
  const affectedLevels = (DB[cfg.levelsKey] || []).filter(lv =>
    (Array.isArray(lv.visibleGroupIds) && lv.visibleGroupIds.includes(groupId)) || (lv.lockedGroupIds || []).includes(groupId));
  const affectedNote = affectedLevels.length
    ? `\n\n⚠️ Nhóm này đang được cấu hình ở ${affectedLevels.length} Cấp Phê Duyệt Cuối Cùng (${affectedLevels.map(lv => lv.label || lv.id).join(', ')}) — sẽ được TỰ ĐỘNG gỡ khỏi danh sách nhóm hiển thị/bắt buộc của các cấp đó.`
    : '';
  if (!confirm(`Xoá nhóm "${group.label}"? Hồ sơ ĐÃ TẠO trước đó không bị ảnh hưởng (quy trình của hồ sơ cũ đã chốt cố định lúc tạo, không đổi theo cấu hình sau này) — chỉ ảnh hưởng lựa chọn cho hồ sơ MỚI từ giờ trở đi.${affectedNote}`)) return;
  const snapshot = snapshotApprovalAdminState(cfg);
  DB[cfg.groupsKey] = (DB[cfg.groupsKey] || []).filter(g => g.id !== groupId);
  DB[cfg.levelsKey] = (DB[cfg.levelsKey] || []).map(lv => ({
    ...lv,
    ...(Array.isArray(lv.visibleGroupIds) && { visibleGroupIds: lv.visibleGroupIds.filter(id => id !== groupId) }),
    ...(Array.isArray(lv.lockedGroupIds) && { lockedGroupIds: lv.lockedGroupIds.filter(id => id !== groupId) })
  }));
  // CHỈ cần ghi collection NHÓM — server tự dọn lại "Cấp" trong CÙNG request đó (nguyên tử hơn 2 lượt
  // ghi rời) và trả kèm version mới của "Cấp" (syncedVersions, xem syncStorageOnce() ở core.js) để lượt
  // "💾 Lưu Phạm Vi" kế tiếp không bị 409 giả do chính lượt xoá này gây ra.
  if (!await syncApprovalAdminKey(moduleKind, cfg.groupsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'DELETE_APPROVAL_GROUP', `Xoá nhóm phê duyệt [${group.label}]${affectedLevels.length ? ` (gỡ khỏi ${affectedLevels.length} cấp phê duyệt)` : ''}`, 'SUCCESS', groupId);
  renderApprovalGroupsTable(moduleKind);
  renderApprovalLevelsTable(moduleKind);
}

async function addApprovalGroup(moduleKind) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const label = String(prompt('Tên nhóm phê duyệt mới:') || '').trim();
  if (!label) return;
  const groups = DB[cfg.groupsKey] || (DB[cfg.groupsKey] = []);
  const order = Math.max(-1, ...groups.map(g => g.order ?? 0)) + 1;
  const newGroup = { id: approvalGroupsGenId(cfg.groupIdPrefix), label, order, singleApprover: false, members: [] };
  if (cfg.hasBlocking) newGroup.blocking = true;
  if (cfg.hasFileReplacement) newGroup.allowFileReplacementProposal = false;
  const snapshot = snapshotApprovalAdminState(cfg);
  groups.push(newGroup);
  if (!await syncApprovalAdminKey(moduleKind, cfg.groupsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'ADD_APPROVAL_GROUP', `Thêm nhóm phê duyệt mới [${label}]`, 'SUCCESS', newGroup.id);
  renderApprovalGroupsTable(moduleKind);
}

async function moveApprovalGroup(moduleKind, groupId, direction) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const groups = (DB[cfg.groupsKey] || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const idx = groups.findIndex(g => g.id === groupId);
  const swapIdx = idx + direction;
  if (idx === -1 || swapIdx < 0 || swapIdx >= groups.length) return;
  const snapshot = snapshotApprovalAdminState(cfg);
  [groups[idx], groups[swapIdx]] = [groups[swapIdx], groups[idx]];
  groups.forEach((g, i) => { g.order = i; });
  DB[cfg.groupsKey] = groups;
  if (!await syncApprovalAdminKey(moduleKind, cfg.groupsKey, snapshot)) return;
  renderApprovalGroupsTable(moduleKind);
}

// ===== Bảng CẤP PHÊ DUYỆT CUỐI CÙNG (levels) =====
function renderApprovalLevelsTable(moduleKind) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const wrap = document.getElementById(cfg.levelsWrapId);
  if (!wrap) return;
  const levels = (DB[cfg.levelsKey] || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const groupItems = (DB[cfg.groupsKey] || []).map(g => ({ value: g.id, label: g.label }));

  const rowsHTML = levels.map((lv, idx) => {
    const isAll = !Array.isArray(lv.visibleGroupIds);
    const allCbId = `aplVisibleAllCb_${moduleKind}_${lv.id}`;
    const visibleWrapId = `aplVisiblePickerWrap_${moduleKind}_${lv.id}`;
    const visiblePickerId = `aplVisiblePicker_${moduleKind}_${lv.id}`;
    const lockedPickerId = `aplLockedPicker_${moduleKind}_${lv.id}`;
    return `
      <tr class="border-b align-top">
        <td class="p-1.5 border text-center whitespace-nowrap">
          <div class="flex flex-col items-center gap-0.5">
            <button type="button" ${idx === 0 ? 'disabled' : ''} data-op="moveApprovalLevel" data-arg0="${moduleKind}" data-arg1="${escapeHtml(lv.id)}" data-arg2="-1" class="text-gray-500 hover:text-gray-800 disabled:opacity-20 leading-none">▲</button>
            <span class="text-[10px] text-gray-400">${idx + 1}</span>
            <button type="button" ${idx === levels.length - 1 ? 'disabled' : ''} data-op="moveApprovalLevel" data-arg0="${moduleKind}" data-arg1="${escapeHtml(lv.id)}" data-arg2="1" class="text-gray-500 hover:text-gray-800 disabled:opacity-20 leading-none">▼</button>
          </div>
        </td>
        <td class="p-1.5 border min-w-[140px]">
          <input type="text" value="${escapeHtml(lv.label || '')}" data-op-change="renameApprovalLevel" data-arg0="${moduleKind}" data-arg1="${escapeHtml(lv.id)}" data-arg-value="2" class="w-full border p-1 rounded text-[11px] font-semibold">
          ${lv.isSystemDefault ? '<span class="block text-[10px] text-sky-600 mt-0.5">🔒 Mặc định hệ thống</span>' : ''}
        </td>
        <td class="p-1.5 border min-w-[200px]">
          <label class="flex items-center gap-1 text-[10px] text-gray-600 mb-1 cursor-pointer">
            <input type="checkbox" id="${allCbId}" ${isAll ? 'checked' : ''} data-op-change="onLevelVisibleAllToggle" data-arg0="${moduleKind}" data-arg1="${escapeHtml(lv.id)}" data-arg-el="2"> Tất cả nhóm (mặc định)
          </label>
          <div id="${visibleWrapId}" class="${isAll ? 'hidden' : ''}">
            <div id="${visiblePickerId}"></div>
          </div>
        </td>
        <td class="p-1.5 border min-w-[200px]">
          <div id="${lockedPickerId}"></div>
        </td>
        <td class="p-1.5 border text-center whitespace-nowrap">
          <button type="button" data-op="saveApprovalLevelGroups" data-arg0="${moduleKind}" data-arg1="${escapeHtml(lv.id)}" class="w-full bg-rose-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-rose-700 mb-1">💾 Lưu Phạm Vi</button>
          ${lv.isSystemDefault
            ? '<span class="text-gray-400 text-[11px]" title="Cấp mặc định hệ thống — không xoá được">🔒</span>'
            : `<button type="button" data-op="deleteApprovalLevel" data-arg0="${moduleKind}" data-arg1="${escapeHtml(lv.id)}" class="text-red-600 text-[11px] font-bold hover:underline">🗑 Xoá</button>`}
        </td>
      </tr>
    `;
  }).join('');

  wrap.innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full text-[11px] border-collapse">
        <thead>
          <tr class="bg-slate-100 text-gray-600">
            <th class="p-1.5 border">Thứ Tự</th>
            <th class="p-1.5 border text-left">Tên Cấp</th>
            <th class="p-1.5 border text-left">Nhóm Được Chọn (hiển thị)</th>
            <th class="p-1.5 border text-left">Nhóm Bắt Buộc (khoá sẵn)</th>
            <th class="p-1.5 border">Thao Tác</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHTML || `<tr><td colspan="5" class="p-3 text-center text-gray-400 italic">Chưa có cấp nào — bấm "+ Thêm Cấp" bên dưới.</td></tr>`}
        </tbody>
      </table>
    </div>
    <button type="button" data-op="addApprovalLevel" data-arg0="${moduleKind}" class="mt-2 bg-emerald-600 text-white px-3 py-1.5 rounded text-[11px] font-bold hover:bg-emerald-700">+ Thêm Cấp</button>
  `;

  levels.forEach(lv => {
    const isAll = !Array.isArray(lv.visibleGroupIds);
    renderMultiSelectDropdown(`aplVisiblePicker_${moduleKind}_${lv.id}`, groupItems, isAll ? [] : lv.visibleGroupIds, {
      placeholder: '🔍 Tìm nhóm để thêm vào phạm vi hiển thị...', emptyText: 'Chưa chọn nhóm nào.',
      chipClass: 'bg-sky-100 text-sky-700', hoverClass: 'hover:bg-sky-50'
    });
    renderMultiSelectDropdown(`aplLockedPicker_${moduleKind}_${lv.id}`, groupItems, lv.lockedGroupIds || [], {
      placeholder: '🔍 Tìm nhóm để khoá bắt buộc...', emptyText: 'Không khoá nhóm nào.',
      chipClass: 'bg-amber-100 text-amber-700', hoverClass: 'hover:bg-amber-50'
    });
  });
}

async function renameApprovalLevel(moduleKind, levelId, newLabel) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const level = (DB[cfg.levelsKey] || []).find(l => l.id === levelId);
  if (!level) return;
  const trimmed = String(newLabel || '').trim();
  if (!trimmed) { alert('Tên cấp không được để trống!'); renderApprovalLevelsTable(moduleKind); return; }
  const snapshot = snapshotApprovalAdminState(cfg);
  level.label = trimmed;
  if (!await syncApprovalAdminKey(moduleKind, cfg.levelsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'RENAME_APPROVAL_LEVEL', `Đổi tên cấp phê duyệt [${levelId}] -> "${trimmed}"`, 'SUCCESS', levelId);
}

// Chỉ đổi hiển thị (ẩn/hiện khối chọn nhóm cụ thể) — KHÔNG tự lưu, chờ bấm "💾 Lưu Phạm Vi" (xem
// saveApprovalLevelGroups() đọc lại đúng trạng thái checkbox này tại thời điểm lưu).
function onLevelVisibleAllToggle(moduleKind, levelId, el) {
  const wrap = document.getElementById(`aplVisiblePickerWrap_${moduleKind}_${levelId}`);
  if (wrap) wrap.classList.toggle('hidden', el.checked);
}

async function saveApprovalLevelGroups(moduleKind, levelId) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const level = (DB[cfg.levelsKey] || []).find(l => l.id === levelId);
  if (!level) return;
  const isAll = !!document.getElementById(`aplVisibleAllCb_${moduleKind}_${levelId}`)?.checked;
  const visibleGroupIds = isAll ? null : getMultiSelectValues(`aplVisiblePicker_${moduleKind}_${levelId}`);
  const lockedGroupIds = getMultiSelectValues(`aplLockedPicker_${moduleKind}_${levelId}`);
  // Nhóm bắt buộc (locked) PHẢI nằm trong phạm vi hiển thị (visible) — nếu không, form tạo hồ sơ sẽ
  // KHÔNG BAO GIỜ render checkbox cho nhóm đó (renderSubmissionApprovalLayerCheckboxes() lọc theo
  // rule.visible), khiến server luôn từ chối vì "thiếu nhóm phê duyệt bắt buộc" mà người dùng không
  // thấy được lý do — chặn sớm ở đây thay vì để lỗi khó hiểu xảy ra lúc tạo hồ sơ thật.
  if (!isAll) {
    const missing = lockedGroupIds.filter(id => !visibleGroupIds.includes(id));
    if (missing.length) {
      const names = missing.map(id => (DB[cfg.groupsKey] || []).find(g => g.id === id)?.label || id).join(', ');
      return alert(`⛔ Nhóm bắt buộc "${names}" phải nằm trong danh sách "Nhóm Được Chọn (hiển thị)" — hoặc bật "Tất cả nhóm".`);
    }
  }
  const snapshot = snapshotApprovalAdminState(cfg);
  level.visibleGroupIds = visibleGroupIds;
  level.lockedGroupIds = lockedGroupIds;
  if (!await syncApprovalAdminKey(moduleKind, cfg.levelsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'SAVE_APPROVAL_LEVEL_SCOPE', `Cập nhật phạm vi cấp phê duyệt [${level.label}]`, 'SUCCESS', levelId);
  alert(`✅ Đã lưu phạm vi cấp "${level.label}"!`);
}

async function deleteApprovalLevel(moduleKind, levelId) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const level = (DB[cfg.levelsKey] || []).find(l => l.id === levelId);
  if (!level) return;
  if (level.isSystemDefault) return alert('Đây là cấp mặc định hệ thống — không xoá được (đảm bảo luôn có 1 cấp dự phòng), chỉ đổi tên được.');
  if (!confirm(`Xoá cấp "${level.label}"? Hồ sơ ĐÃ TẠO trước đó không bị ảnh hưởng (quy trình của hồ sơ cũ đã chốt cố định lúc tạo, không đổi theo cấu hình sau này) — chỉ ảnh hưởng lựa chọn cho hồ sơ MỚI từ giờ trở đi.`)) return;
  const snapshot = snapshotApprovalAdminState(cfg);
  DB[cfg.levelsKey] = (DB[cfg.levelsKey] || []).filter(l => l.id !== levelId);
  if (!await syncApprovalAdminKey(moduleKind, cfg.levelsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'DELETE_APPROVAL_LEVEL', `Xoá cấp phê duyệt [${level.label}]`, 'SUCCESS', levelId);
  renderApprovalLevelsTable(moduleKind);
}

async function addApprovalLevel(moduleKind) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const label = String(prompt('Tên cấp phê duyệt cuối cùng mới:') || '').trim();
  if (!label) return;
  const levels = DB[cfg.levelsKey] || (DB[cfg.levelsKey] = []);
  const order = Math.max(-1, ...levels.map(l => l.order ?? 0)) + 1;
  const newLevel = { id: approvalGroupsGenId(cfg.levelIdPrefix), label, order, visibleGroupIds: null, lockedGroupIds: [], isSystemDefault: false };
  const snapshot = snapshotApprovalAdminState(cfg);
  levels.push(newLevel);
  if (!await syncApprovalAdminKey(moduleKind, cfg.levelsKey, snapshot)) return;
  logSystemAction(cfg.logTag, 'ADD_APPROVAL_LEVEL', `Thêm cấp phê duyệt mới [${label}]`, 'SUCCESS', newLevel.id);
  renderApprovalLevelsTable(moduleKind);
}

async function moveApprovalLevel(moduleKind, levelId, direction) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[moduleKind];
  const levels = (DB[cfg.levelsKey] || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const idx = levels.findIndex(l => l.id === levelId);
  const swapIdx = idx + direction;
  if (idx === -1 || swapIdx < 0 || swapIdx >= levels.length) return;
  const snapshot = snapshotApprovalAdminState(cfg);
  [levels[idx], levels[swapIdx]] = [levels[swapIdx], levels[idx]];
  levels.forEach((l, i) => { l.order = i; });
  DB[cfg.levelsKey] = levels;
  if (!await syncApprovalAdminKey(moduleKind, cfg.levelsKey, snapshot)) return;
  renderApprovalLevelsTable(moduleKind);
}

// Giữ nguyên 2 tên hàm cũ (gọi từ module-hethong-tabs.js switchSystemSubTab() — không cần sửa nơi gọi)
// — mỗi hàm vẽ CẢ bảng Nhóm lẫn bảng Cấp của đúng module đó.
function renderSubmissionApprovalGroups() {
  renderApprovalGroupsTable('submission');
  renderApprovalLevelsTable('submission');
}
function renderContractApprovalGroups() {
  renderApprovalGroupsTable('contract');
  renderApprovalLevelsTable('contract');
}

// ===== Tải Mẫu / Nhập Excel / Xuất Excel — "🖋️ Nhóm Phê Duyệt Trình/HĐ" (kind 'submission'/'contract')
// VÀ "🖊️ Nhóm Phê Duyệt Cuối" (10 kind EXTRA_APPROVAL, DÙNG CHUNG 1 file/1 route gộp cả 10 module) —
// 10/2026, dựng trên lib/approvalGroupsExcel.js + lib/groupedExcelImport.js (server). CHỈ server trả
// preview {groupsByModule, levelsByModule, errors} — mọi việc GHI vào DB.<key> + gọi syncStorage() đều ở
// ĐÂY (client), cùng khuôn "chụp state -> sửa -> await -> phục hồi nếu thất bại" như mọi CRUD khác ở file
// này (snapshotApprovalAdminState()/syncApprovalAdminKey() ở trên).
//
// TIE-BREAK (đã xác nhận với người dùng, giống các màn Excel khác cùng đợt): cột "Mã Nhóm"/"Mã Cấp" khớp
// ĐÚNG `id` đã có trong DB.<groupsKey>/DB.<levelsKey> của ĐÚNG module đó -> THAY THẾ (giữ nguyên id, ghi
// đè mọi field khác bằng giá trị trong file); không khớp (kể cả mã TẠM admin tự gõ cho bản ghi mới, xem
// CODE_NOTE ở lib/approvalGroupsExcel.js) -> TẠO MỚI, id tự sinh qua approvalGroupsGenId() — KHÔNG BAO
// GIỜ dùng text admin gõ ở cột này làm id thật.
const EXTRA_APPROVAL_MODULE_KEYS_LIST = Object.keys(EXTRA_APPROVAL_MODULE_LABELS);
const approvalGroupsExcelPreview = {}; // key: 'submission'|'contract'|'_EXTRA' -> {fileName, groupsByModule, levelsByModule, errors}

function approvalGroupsExcelPreviewKey(kind) {
  // 10 kind EXTRA_APPROVAL CHIA SẺ đúng 1 bản preview (file gộp cả 10 module) — không phân biệt theo
  // moduleKey đang xem ở dropdown.
  return EXTRA_APPROVAL_MODULE_KEYS_LIST.includes(kind) ? '_EXTRA' : kind;
}

async function downloadApprovalGroupsTemplate(kind) {
  const fileName = EXTRA_APPROVAL_MODULE_KEYS_LIST.includes(kind) ? 'Mau_NhomPheDuyetCuoi.xlsx' : `Mau_NhomPheDuyet_${kind}.xlsx`;
  await downloadFileFromServerGet(`/api/admin/approval-groups-excel/${encodeURIComponent(kind)}/template`, fileName);
}

// Dựng {groupCols, levelCols, groupRows, levelRows} từ DB thật để Xuất Excel — kind EXTRA_APPROVAL lặp
// qua CẢ 10 module (không chỉ module đang xem ở dropdown), cột "Mã Nhóm"/"Mã Cấp" = id THẬT (Xuất rồi
// Nhập lại ngay sẽ được coi là THAY THẾ, không tạo trùng).
function buildApprovalGroupsExportSheets(kind) {
  const cfg = APPROVAL_GROUPS_ADMIN_CONFIG[kind];
  const isExtra = EXTRA_APPROVAL_MODULE_KEYS_LIST.includes(kind);
  const moduleKeys = isExtra ? EXTRA_APPROVAL_MODULE_KEYS_LIST : [null];
  const yn = (v) => (v ? 'Có' : 'Không');

  const groupCols = [
    ...(isExtra ? [{ key: 'moduleKey', header: 'Module' }] : []),
    { key: 'code', header: 'Mã Nhóm' },
    { key: 'label', header: 'Tên Nhóm' },
    { key: 'order', header: 'Thứ Tự' },
    { key: 'actionLabel', header: 'Nhãn Phê Duyệt' },
    { key: 'singleApprover', header: 'Chỉ 1 Người?' },
    ...(cfg.hasBlocking ? [{ key: 'blocking', header: 'Chặn Quy Trình?' }] : []),
    ...(cfg.hasFileReplacement ? [{ key: 'allowFileReplacementProposal', header: 'Đề Xuất Thay File?' }] : []),
    { key: 'member', header: 'Username Thành Viên' }
  ];
  const levelCols = [
    ...(isExtra ? [{ key: 'moduleKey', header: 'Module' }] : []),
    { key: 'code', header: 'Mã Cấp' },
    { key: 'label', header: 'Tên Cấp' },
    { key: 'order', header: 'Thứ Tự' },
    { key: 'lockedGroupIds', header: 'Mã Nhóm Bắt Buộc' },
    { key: 'groupId', header: 'Mã Nhóm Hiển Thị' }
  ];

  const groupRows = [];
  const levelRows = [];
  moduleKeys.forEach(mk => {
    const gKey = mk ? `extraApprovalGroups_${mk}` : cfg.groupsKey;
    const lKey = mk ? `extraApprovalLevels_${mk}` : cfg.levelsKey;
    const groups = (DB[gKey] || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const levels = (DB[lKey] || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    groups.forEach(g => {
      const base = {
        moduleKey: mk || '', code: g.id, label: g.label, order: g.order ?? 0,
        actionLabel: g.actionLabel || '', singleApprover: yn(g.singleApprover)
      };
      if (cfg.hasBlocking) base.blocking = yn(g.blocking !== false);
      if (cfg.hasFileReplacement) base.allowFileReplacementProposal = yn(g.allowFileReplacementProposal);
      const members = (g.members || []).length ? g.members : [''];
      members.forEach(m => groupRows.push({ ...base, member: m }));
    });
    levels.forEach(lv => {
      const base = { moduleKey: mk || '', code: lv.id, label: lv.label, order: lv.order ?? 0, lockedGroupIds: (lv.lockedGroupIds || []).join('; ') };
      const groupIds = Array.isArray(lv.visibleGroupIds) ? lv.visibleGroupIds : [''];
      groupIds.forEach(gid => levelRows.push({ ...base, groupId: gid }));
    });
  });
  return { groupCols, levelCols, groupRows, levelRows };
}

async function exportApprovalGroupsExcel(kind) {
  const { groupCols, levelCols, groupRows, levelRows } = buildApprovalGroupsExportSheets(kind);
  const fileName = EXTRA_APPROVAL_MODULE_KEYS_LIST.includes(kind) ? 'NhomPheDuyetCuoi.xlsx' : `NhomPheDuyet_${kind}.xlsx`;
  await downloadMultiSheetXlsxFromServer(fileName, [
    { sheetName: 'Nhóm', columns: groupCols, rows: groupRows },
    { sheetName: 'Cấp', columns: levelCols, rows: levelRows }
  ]);
}

function approvalGroupsImportStatusElId(kind) {
  return `apgExcelStatus_${approvalGroupsExcelPreviewKey(kind)}`;
}
function approvalGroupsImportPreviewElId(kind) {
  return `apgExcelPreview_${approvalGroupsExcelPreviewKey(kind)}`;
}

async function onApprovalGroupsImportFileChange(kind, event) {
  const file = event.target.files[0];
  event.target.value = ''; // cho phép chọn lại đúng file đó lần sau
  if (!file) return;
  const pk = approvalGroupsExcelPreviewKey(kind);
  delete approvalGroupsExcelPreview[pk];
  renderApprovalGroupsImportPreview(kind);
  const statusEl = document.getElementById(approvalGroupsImportStatusElId(kind));
  if (statusEl) statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  let data;
  try {
    const res = await fetch(`/api/admin/approval-groups-excel/${encodeURIComponent(kind)}/parse`, { method: 'POST', body: formData });
    if (res.status === 401) return handleSessionExpired();
    data = await res.json().catch(() => ({}));
    if (!res.ok) { if (statusEl) statusEl.innerText = `⛔ ${data.error || 'Không đọc được file Excel'}`; return; }
  } catch (e) {
    if (statusEl) statusEl.innerText = `⛔ Không thể kết nối tới máy chủ: ${e.message}`;
    return;
  }
  approvalGroupsExcelPreview[pk] = {
    fileName: data.fileName || file.name,
    groupsByModule: data.groupsByModule || {}, levelsByModule: data.levelsByModule || {}, errors: data.errors || []
  };
  renderApprovalGroupsImportPreview(kind);
}

function cancelApprovalGroupsImport(kind) {
  delete approvalGroupsExcelPreview[approvalGroupsExcelPreviewKey(kind)];
  renderApprovalGroupsImportPreview(kind);
}

// Tóm tắt đếm module/nhóm/cấp sẽ bị ảnh hưởng — hiện TRƯỚC khi admin bấm xác nhận lưu.
function renderApprovalGroupsImportPreview(kind) {
  const pk = approvalGroupsExcelPreviewKey(kind);
  const wrap = document.getElementById(approvalGroupsImportPreviewElId(kind));
  const statusEl = document.getElementById(approvalGroupsImportStatusElId(kind));
  const state = approvalGroupsExcelPreview[pk];
  if (!wrap) return;
  if (!state) { wrap.innerHTML = ''; wrap.classList.add('hidden'); if (statusEl) statusEl.innerText = ''; return; }
  const moduleKeys = Object.keys({ ...state.groupsByModule, ...state.levelsByModule });
  const totalGroups = Object.values(state.groupsByModule).reduce((s, arr) => s + arr.length, 0);
  const totalLevels = Object.values(state.levelsByModule).reduce((s, arr) => s + arr.length, 0);
  if (statusEl) {
    statusEl.innerText = `📄 "${state.fileName}": ${totalGroups} nhóm, ${totalLevels} cấp` +
      (pk === '_EXTRA' ? ` (${moduleKeys.length} quy trình)` : '') +
      (state.errors.length ? `, ${state.errors.length} lỗi` : '') + ' — kiểm tra rồi bấm Xác Nhận.';
  }
  const errorsHtml = state.errors.length
    ? `<div class="border border-red-200 bg-red-50 rounded p-1.5 max-h-32 overflow-y-auto text-[11px]"><div class="font-bold text-red-700 mb-0.5">⚠️ ${state.errors.length} lỗi — sửa lại file rồi nhập lại (sẽ KHÔNG lưu gì nếu còn lỗi):</div><ul class="list-disc pl-4 text-red-700">${state.errors.map(e => `<li>${e.sheet ? `[${escapeHtml(e.sheet)}] ` : ''}${e.row ? `Dòng ${escapeHtml(String(e.row))}: ` : ''}${escapeHtml(e.message)}</li>`).join('')}</ul></div>`
    : '';
  const canConfirm = !state.errors.length && (totalGroups > 0 || totalLevels > 0);
  wrap.innerHTML = `${errorsHtml}
    <div class="flex gap-2 mt-1.5">
      ${canConfirm ? `<button type="button" data-op="confirmApprovalGroupsImport" data-arg0="${escapeHtml(kind)}" class="flex-1 bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">✅ Xác Nhận Nhập (${totalGroups} nhóm, ${totalLevels} cấp)</button>` : ''}
      <button type="button" data-op="cancelApprovalGroupsImport" data-arg0="${escapeHtml(kind)}" class="bg-gray-200 text-gray-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-300">Huỷ</button>
    </div>`;
  wrap.classList.remove('hidden');
}

// resolveApprovalGroupRef(text, groups) — "Mã Nhóm Bắt Buộc"/"Mã Nhóm Hiển Thị" ở sheet "Cấp" chấp nhận
// CẢ id thật LẪN tên nhãn (label) — ưu tiên khớp id trước, không khớp thì thử khớp label (không phân
// biệt hoa/thường). Trả id thật nếu khớp, null nếu không (caller tự báo lỗi rõ ràng kèm text gốc).
function resolveApprovalGroupRef(text, groups) {
  const byId = groups.find(g => g.id === text);
  if (byId) return byId.id;
  const norm = String(text || '').trim().toLowerCase();
  const byLabel = groups.find(g => String(g.label || '').trim().toLowerCase() === norm);
  return byLabel ? byLabel.id : null;
}

// Gộp 1 danh sách bản ghi import (groups HOẶC levels, CÙNG 1 module) vào danh sách hiện có theo đúng
// tie-break (khớp id thật -> THAY THẾ; không khớp -> TẠO MỚI, id tự sinh). buildRecord(imported, idOrNull)
// trả về bản ghi hoàn chỉnh để lưu (idOrNull = id hiện có nếu THAY THẾ, null nếu TẠO MỚI — hàm tự quyết
// định dùng id cũ hay approvalGroupsGenId()).
function mergeApprovalGroupsImportList(existingList, importedList, idPrefix, buildRecord) {
  // Thấp (đã vá, audit v25.51→v25.63): "Mã Nhóm"/"Mã Cấp" gõ khác hoa/thường mã hiện có (VD "grp1" khi mã
  // thật là "GRP1") từng bị coi là KHÔNG khớp -> tạo trùng lặp dòng mới thay vì thay thế đúng dòng cũ —
  // đối chiếu KHÔNG phân biệt hoa/thường (so khớp bằng Map theo key đã lowercase), vẫn GIỮ NGUYÊN id gốc
  // đã có (không đổi hoa/thường theo file nhập, chỉ dùng để xác định THAY THẾ hay TẠO MỚI).
  const normId = (s) => String(s ?? '').trim().toLowerCase();
  const existingById = new Map((existingList || []).map(x => [x.id, x]));
  const existingIdByNorm = new Map((existingList || []).map(x => [normId(x.id), x.id]));
  const result = (existingList || []).slice();
  importedList.forEach(imported => {
    const matchId = existingIdByNorm.get(normId(imported.code)) ?? null;
    const id = matchId || approvalGroupsGenId(idPrefix);
    const record = buildRecord(imported, matchId ? existingById.get(matchId) : null, id);
    const idx = result.findIndex(x => x.id === id);
    if (idx !== -1) result[idx] = record; else result.push(record);
  });
  return result;
}

// Xử lý TRỌN VẸN 1 module (groupsKey/levelsKey): gộp Nhóm -> gộp Cấp (resolve lockedGroupIds/
// visibleGroupIds dựa trên danh sách Nhóm VỪA GỘP, chấp nhận cả id thật lẫn label) -> validate locked⊆visible
// -> trả {ok, groups, levels, errors} (errors: lỗi resolve/validate phát hiện Ở BƯỚC NÀY, KHÁC errors đã
// có từ bước parse). KHÔNG đụng DB/network — hàm thuần, dễ test.
function computeApprovalGroupsModuleMerge(cfg, existingGroups, existingLevels, importedGroups, importedLevels) {
  const errors = [];
  const groups = mergeApprovalGroupsImportList(existingGroups, importedGroups, cfg.groupIdPrefix, (imported, old, id) => {
    const rec = {
      id, label: imported.label, order: imported.order,
      singleApprover: !!imported.singleApprover, members: imported.members.slice()
    };
    if (imported.actionLabel) rec.actionLabel = imported.actionLabel;
    if (cfg.hasBlocking) rec.blocking = imported.blocking !== false;
    if (cfg.hasFileReplacement) rec.allowFileReplacementProposal = !!imported.allowFileReplacementProposal;
    if (old && old.isSystemDefault) rec.isSystemDefault = true;
    return rec;
  });

  const levels = mergeApprovalGroupsImportList(existingLevels, importedLevels, cfg.levelIdPrefix, (imported, old, id) => {
    let visibleGroupIds = null;
    if (Array.isArray(imported.visibleGroupIds)) {
      visibleGroupIds = [];
      imported.visibleGroupIds.forEach(text => {
        const gid = resolveApprovalGroupRef(text, groups);
        if (!gid) errors.push({ sheet: 'Cấp', message: `Mã Cấp "${imported.code}" (${imported.label}): "Mã Nhóm Hiển Thị" = "${text}" không khớp Nhóm nào (đã Nhập ở sheet "Nhóm" hoặc đang có sẵn) — kiểm tra lại chính tả/mã.` });
        // Thấp (đã vá, audit v25.51→v25.63): dedupe khi admin gõ TRÙNG cùng Mã Nhóm/nhãn nhiều lần trong
        // CÙNG 1 ô (VD "A;A;B") — không có lý do giữ id trùng lặp trong mảng lưu xuống CSDL.
        else if (!visibleGroupIds.includes(gid)) visibleGroupIds.push(gid);
      });
    }
    const lockedGroupIds = [];
    (imported.lockedGroupIds || []).forEach(text => {
      const gid = resolveApprovalGroupRef(text, groups);
      if (!gid) errors.push({ sheet: 'Cấp', message: `Mã Cấp "${imported.code}" (${imported.label}): "Mã Nhóm Bắt Buộc" = "${text}" không khớp Nhóm nào — kiểm tra lại chính tả/mã.` });
      else if (!lockedGroupIds.includes(gid)) lockedGroupIds.push(gid);
    });
    if (Array.isArray(visibleGroupIds)) {
      const missing = lockedGroupIds.filter(id => !visibleGroupIds.includes(id));
      if (missing.length) {
        const names = missing.map(id => groups.find(g => g.id === id)?.label || id).join(', ');
        errors.push({ sheet: 'Cấp', message: `Mã Cấp "${imported.code}" (${imported.label}): nhóm bắt buộc "${names}" phải nằm trong "Mã Nhóm Hiển Thị" (hoặc để "Mã Nhóm Hiển Thị" trống hết = Tất cả nhóm).` });
      }
    }
    const rec = { id, label: imported.label, order: imported.order, visibleGroupIds, lockedGroupIds };
    if (old && old.isSystemDefault) rec.isSystemDefault = true;
    return rec;
  });

  return { ok: !errors.length, groups, levels, errors };
}

// Xác nhận Nhập Excel: với MỖI module bị ảnh hưởng (1 module cho 'submission'/'contract', có thể TỚI 10
// module cho EXTRA_APPROVAL — chỉ những module THỰC SỰ xuất hiện trong file) — gộp groups+levels, lưu
// groups TRƯỚC rồi levels SAU (Cấp tham chiếu id Nhóm), rollback CỤC BỘ (local state) nếu 1 trong 2 lưu
// thất bại. KHÔNG atomics 2 collection ở server (hạ tầng ghi hiện có chỉ có 1 collection/request) — nếu
// lưu Nhóm THÀNH CÔNG nhưng lưu Cấp THẤT BẠI, Nhóm đã lưu vẫn giữ nguyên trên server (chỉ Cấp bị phục hồi
// cục bộ) — admin thử lại "Xác Nhận Nhập" lần nữa là đủ (Nhóm module đó giờ đã khớp thật, lần lưu Nhóm kế
// tiếp sẽ là "không đổi gì" an toàn).
async function confirmApprovalGroupsImport(kind) {
  const pk = approvalGroupsExcelPreviewKey(kind);
  const state = approvalGroupsExcelPreview[pk];
  const statusEl = document.getElementById(approvalGroupsImportStatusElId(kind));
  if (!state) return;
  const isExtra = pk === '_EXTRA';
  const moduleKeys = isExtra
    ? Object.keys({ ...state.groupsByModule, ...state.levelsByModule })
    : ['_single'];

  const allErrors = [];
  const perModule = [];
  moduleKeys.forEach(mk => {
    const cfg = isExtra ? APPROVAL_GROUPS_ADMIN_CONFIG[mk] : APPROVAL_GROUPS_ADMIN_CONFIG[kind];
    if (!cfg) return; // phòng hờ mk không hợp lệ (đã bị chặn ở lớp parse-theo-cột enum, không nên xảy ra)
    const gKey = cfg.groupsKey, lKey = cfg.levelsKey;
    const merge = computeApprovalGroupsModuleMerge(
      cfg, DB[gKey] || [], DB[lKey] || [],
      state.groupsByModule[mk] || [], state.levelsByModule[mk] || []
    );
    if (!merge.ok) allErrors.push(...merge.errors.map(e => ({ ...e, moduleKey: isExtra ? mk : undefined })));
    perModule.push({ moduleKey: mk, cfg, gKey, lKey, groups: merge.groups, levels: merge.levels });
  });

  if (allErrors.length) {
    const html = `<div class="border border-red-200 bg-red-50 rounded p-1.5 max-h-32 overflow-y-auto text-[11px]"><div class="font-bold text-red-700 mb-0.5">⚠️ ${allErrors.length} lỗi đối chiếu Nhóm/Cấp — CHƯA lưu gì:</div><ul class="list-disc pl-4 text-red-700">${allErrors.map(e => `<li>${e.moduleKey ? `[${escapeHtml(EXTRA_APPROVAL_MODULE_LABELS[e.moduleKey] || e.moduleKey)}] ` : ''}${escapeHtml(e.message)}</li>`).join('')}</ul></div>`;
    const wrap = document.getElementById(approvalGroupsImportPreviewElId(kind));
    if (wrap) { wrap.innerHTML = html; wrap.classList.remove('hidden'); }
    return;
  }

  if (!confirm(`Xác nhận lưu Nhập Excel — ảnh hưởng ${perModule.length} quy trình/nhóm, tổng ${perModule.reduce((s, m) => s + m.groups.length, 0)} Nhóm + ${perModule.reduce((s, m) => s + m.levels.length, 0)} Cấp?`)) return;

  if (statusEl) statusEl.innerText = '⏳ Đang lưu...';
  let okCount = 0;
  const failedModules = [];
  for (const m of perModule) {
    const snapshot = { [m.gKey]: JSON.parse(JSON.stringify(DB[m.gKey] || [])), [m.lKey]: JSON.parse(JSON.stringify(DB[m.lKey] || [])) };
    DB[m.gKey] = m.groups;
    const savedGroups = await syncStorage(m.gKey, { baseline: snapshot[m.gKey] });
    if (!savedGroups) {
      DB[m.gKey] = snapshot[m.gKey]; DB[m.lKey] = snapshot[m.lKey];
      failedModules.push(m.moduleKey);
      continue;
    }
    DB[m.lKey] = m.levels;
    const savedLevels = await syncStorage(m.lKey, { baseline: snapshot[m.lKey] });
    if (!savedLevels) {
      // Nhóm ĐÃ lưu thành công trên server ở bước trên — chỉ phục hồi Cấp cục bộ (xem chú thích hàm).
      DB[m.lKey] = snapshot[m.lKey];
      failedModules.push(m.moduleKey);
      continue;
    }
    okCount++;
    logSystemAction(m.cfg.logTag, 'IMPORT_APPROVAL_GROUPS_EXCEL',
      `Nhập Excel Nhóm/Cấp Phê Duyệt: ${m.groups.length} nhóm, ${m.levels.length} cấp`, 'SUCCESS', m.moduleKey);
  }

  delete approvalGroupsExcelPreview[pk];
  if (statusEl) {
    statusEl.innerText = failedModules.length
      ? `⚠️ Đã lưu ${okCount}/${perModule.length} quy trình — LỖI: ${failedModules.map(mk => EXTRA_APPROVAL_MODULE_LABELS[mk] || mk).join(', ')} (thử Nhập lại file cho các quy trình này).`
      : `✅ Đã lưu Nhập Excel cho ${okCount} quy trình.`;
  }
  renderApprovalGroupsImportPreview(kind);

  // Vẽ lại ĐÚNG đúng bảng đang hiển thị (tránh vẽ nhầm dữ liệu module khác vào chung 1 wrap div của
  // EXTRA_APPROVAL trong lúc đang lặp lưu nhiều module ở trên).
  if (isExtra) renderExtraApprovalAdminSection();
  else { renderApprovalGroupsTable(kind); renderApprovalLevelsTable(kind); }
}

function cancelPermFormEdit() {
  editingGroupId = null;
  toggleUserPermFormMode('USER');
  resetUserForm();
  document.getElementById('userPermFormWrap').classList.add('hidden');
  renderPaneBar('adminPerms'); // tab con của form biến mất, về lại danh sách đang xem trước đó
}

// Đọc + xác thực phần DỮ LIỆU CHUNG của form Người dùng (dùng cho cả sửa người có sẵn, lưu ngay 1
// người mới, và thêm 1 người mới vào danh sách chờ — xem saveUser()/addUserToStagingList()). Trả về
// null (đã tự alert lý do) nếu có lỗi.
// Vị Trí Làm Việc (10/2026 — danh mục MỞ, xem defaults.js positionTypes/getPosType*() ở core.js) — chọn
// HO hiện select Phòng Ban (nguồn DB.depts) + ẩn 2 ô còn lại, chọn Siêu Thị thì hiện ô Siêu Thị
// (DB.stores), chọn 1 Vị Trí Làm Việc TỰ THÊM (VD "Kho") thì hiện ô "Địa Điểm" dùng ĐÚNG danh sách
// locations[] riêng của Vị Trí đó (uCustomLocationFieldWrap, xem systemSection.html). Dù chọn nguồn
// nào, chỉ 1 giá trị chuỗi duy nhất được ghi vào user.dept khi lưu (xem readUserFormState()) — mọi
// workflow/quyền scope hiện có dùng user.dept làm khoá tra cứu không cần biết/quan tâm giá trị đó đến
// từ danh mục nào.
function onUserPosTypeChange() {
  const posType = document.getElementById('uPosType').value;
  document.getElementById('uDeptFieldWrap').classList.toggle('hidden', posType !== 'HO');
  // Khối/Ban (10/2026) — chỉ có ý nghĩa khi Vị Trí = HO (lọc DANH SÁCH PHÒNG BAN ngay cạnh), ẩn cùng
  // lúc với uDeptFieldWrap.
  document.getElementById('uKhoiBanFieldWrap')?.classList.toggle('hidden', posType !== 'HO');
  document.getElementById('uStoreFieldWrap').classList.toggle('hidden', posType !== 'STORE');
  const customWrap = document.getElementById('uCustomLocationFieldWrap');
  const isCustom = posType !== 'HO' && posType !== 'STORE';
  if (customWrap) {
    customWrap.classList.toggle('hidden', !isCustom);
    if (isCustom) {
      const sel = document.getElementById('uCustomLocation');
      const current = sel.value;
      const locations = getPosTypeLocations(posType);
      sel.innerHTML = locations.map(l => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('');
      if (locations.includes(current)) sel.value = current;
    }
  }
  populateUserJobTitleOptions(posType);
}

// populateUserJobTitleOptions() CHUYỂN sang core.js (Hạ tầng: nạp module theo cụm, đợt 7) —
// populateDropdowns() gọi thẳng hàm này ở MỌI switchTab() (không riêng gì tab Hệ Thống/Admin).

// Khối/Ban (10/2026) — đổi Khối/Ban thì LỌC lại "Phòng Ban" theo đúng danh sách con đã gán ở Quản Lý
// Danh Mục (DB.deptGroups), XOÁ lựa chọn Phòng Ban cũ (có thể không còn thuộc Khối mới chọn) — để trống
// Khối/Ban thì Phòng Ban hiện lại ĐẦY ĐỦ như hành vi cũ (xem populateUserDeptOptions() ở core.js).
function onUserKhoiBanChange() {
  const khoiId = document.getElementById('uKhoiBan').value;
  populateUserDeptOptions(khoiId, '');
}

// findOnboardingStartDateCandidates(email, name) — tra DB.hrProcesses (ONBOARDING) khớp theo Email HOẶC
// Họ Tên đã điền — tách riêng khỏi 2 hàm dùng nó ngay dưới (tự động lúc gõ VÀ nút bấm tay) để chỉ giữ
// ĐÚNG 1 nguồn logic khớp, không lặp lại.
//
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng — "ngày vào ở phân quyền không hiển thị, không tự liên kết"):
// điều kiện lọc gõ nhầm `p.type === 'ONBOARDING'` — field THẬT trên bản ghi hrProcesses là `processType`
// (xem lib/createValidation.js/lib/recordActions.js), KHÔNG có field `type` nào cả. `p.type` luôn
// `undefined`, nên `candidates` LUÔN rỗng — nút "📋 Lấy từ Onboarding" báo "Không tìm thấy" với MỌI
// trường hợp, kể cả khi quy trình Onboarding khớp đúng Email/Họ Tên đã tồn tại thật.
function findOnboardingStartDateCandidates(email, name) {
  return (DB.hrProcesses || []).filter(p => p.processType === 'ONBOARDING' && p.startDate &&
    ((email && (p.email || '').trim().toLowerCase() === email) || (name && (p.fullName || '').trim().toLowerCase() === name)));
}

// loadStartDateDirectoryCache() — LỖI ĐÃ VÁ (11/2026, báo cáo người dùng: hồ sơ ĐÃ CÓ "Ngày vào HCRC"
// nhưng "Tìm Trong Onboarding/Hồ Sơ NS" vẫn báo "không tìm thấy") — findEmployeeProfileStartDateCandidates()
// bản đầu (v30.81) đọc thẳng `DB.employeeProfiles`, nhưng collection này KHÔNG BAO GIỜ được nạp vào
// DB.* ở client qua bất kỳ đường nào (employeeProfiles bị chặn hẳn khỏi GET /api/data chung — dữ liệu
// nhạy cảm, xem CLAUDE.md) — `DB.employeeProfiles` LUÔN rỗng thật sự, chỉ "có vẻ hoạt động" lúc test vì
// test tự seed tay mảng đó (sai với thực tế production). Đổi sang gọi THẬT GET /api/hr-profile/
// employee-directory (đã có joinDateAtHcrc từ bản vá này, xem routes/employeeProfile.js) — cache 1
// LẦN/trang (tái dùng), KHÔNG dùng chung `_employeeCodeDirectoryCache` ở core.js (hình dạng khác — Map
// employeeCode->username, không giữ joinDateAtHcrc) để tránh đụng chạm cache đang dùng cho luồng dán
// hàng loạt Mã NV khác. Route gác canFullViewProfiles()/canManageContracts() — nếu admin đang đăng nhập
// không có 1 trong 2 quyền đó, fetch 403 -> coi như KHÔNG tìm thấy gì (im lặng, đúng tinh thần "chỉ là
// gợi ý" đã có, không phải lỗi).
let _hrpStartDateDirectoryCache = null;
async function loadStartDateDirectoryCache() {
  if (_hrpStartDateDirectoryCache) return _hrpStartDateDirectoryCache;
  try {
    const res = await fetch('/api/hr-profile/employee-directory');
    _hrpStartDateDirectoryCache = res.ok ? ((await res.json()).directory || []) : [];
  } catch (e) { _hrpStartDateDirectoryCache = []; }
  return _hrpStartDateDirectoryCache;
}

// findEmployeeProfileStartDateCandidates(username, email, name) — NGUỒN 2 (MỚI 11/2026, theo báo cáo
// người dùng "các hồ sơ cũ up lên phần mềm không qua onboarding") — CHỈ dùng khi nguồn 1 (Onboarding ở
// trên) không tìm thấy gì: hồ sơ Nhân Sự tạo tay/import Excel trực tiếp (không qua quy trình Onboarding)
// KHÔNG có bản ghi hrProcesses nào để tra, nhưng vẫn có sẵn field joinDateAtHcrc ("Ngày vào HCRC") lưu
// ngay trên chính hồ sơ. Khớp theo thứ tự ưu tiên CHẮC CHẮN nhất trước: (1) hồ sơ đã liên kết ĐÚNG
// username đang sửa — chắc chắn tuyệt đối, dùng được cả khi Email/Họ Tên bỏ trống; (2) Email/Họ Tên của
// TÀI KHOẢN VPDT đã liên kết (DB.users, qua d.username); (3) Họ Tên trực tiếp trên directory (hồ sơ CHƯA
// liên kết tài khoản nào — case tạo tài khoản MỚI cho người đã có hồ sơ từ trước, employee-directory tự
// resolve đúng tên qua resolveProfileDisplayName() dù chưa có username).
async function findEmployeeProfileStartDateCandidates(username, email, name) {
  const directory = await loadStartDateDirectoryCache();
  return directory.filter(d => {
    if (!d.joinDateAtHcrc) return false;
    if (username && d.username === username) return true;
    if (!email && !name) return false;
    const linkedUser = d.username ? (DB.users || []).find(u => u.username === d.username) : null;
    const dEmail = (linkedUser?.email || '').trim().toLowerCase();
    const dName = (linkedUser?.name || d.fullName || '').trim().toLowerCase();
    return (email && dEmail === email) || (name && dName === name);
  }).map(d => {
    const linkedUser = d.username ? (DB.users || []).find(u => u.username === d.username) : null;
    return { employeeCode: d.employeeCode, fullName: linkedUser?.name || d.fullName || '(chưa liên kết tài khoản)', startDate: d.joinDateAtHcrc };
  });
}

// findStartDateCandidates(username, email, name) — gộp CẢ 2 nguồn thành 1 điểm gọi dùng chung cho cả
// bản tự động lẫn nút bấm tay bên dưới: ưu tiên Onboarding (nguồn 1, đáng tin hơn — ghi nhận thật lúc
// tuyển dụng); CHỈ rơi về Hồ Sơ Nhân Sự (nguồn 2) khi nguồn 1 rỗng — đúng yêu cầu người dùng "lấy thêm từ
// hồ sơ nhân sự NẾU onboarding không tìm thấy", không trộn lẫn 2 nguồn cùng lúc (tránh 1 người lên danh
// sách 2 lần nếu trùng cả Email ở cả 2 nơi).
async function findStartDateCandidates(username, email, name) {
  const fromOnboarding = findOnboardingStartDateCandidates(email, name);
  if (fromOnboarding.length) return { candidates: fromOnboarding, source: 'Onboarding' };
  return { candidates: await findEmployeeProfileStartDateCandidates(username, email, name), source: 'Hồ Sơ Nhân Sự' };
}

// autoFillStartDateFromOnboarding() (MỚI 11/2026, theo yêu cầu TRỰC TIẾP người dùng — "tôi muốn tự động
// link, không có mới bấm nút kéo") — gắn data-op-change trên CẢ #uEmail lẫn #uFullName: rời khỏi 1 trong
// 2 ô này (sau khi gõ xong) tự dò khớp Onboarding NGAY, KHÔNG cần bấm nút. Im lặng hoàn toàn (không alert)
// — chỉ tự điền khi khớp ĐÚNG 1 kết quả RÕ RÀNG, không đụng tới ô "Ngày Vào Làm Việc" nếu đã có sẵn giá
// trị (tránh ghi đè ngày admin đã tự sửa tay, hoặc ngày đã có sẵn lúc Sửa 1 tài khoản cũ) và không tự
// chọn khi có NHIỀU hồ sơ cùng khớp (mơ hồ, để admin tự bấm nút "📋 Tìm Trong Onboarding" bên dưới chọn tay).
// Nút đó vẫn giữ nguyên hành vi CŨ (báo rõ kết quả/cho chọn khi nhiều kết quả) — chỉ còn cần dùng khi tự
// động KHÔNG tìm thấy gì (0 hoặc nhiều kết quả), đúng như người dùng yêu cầu.
async function autoFillStartDateFromOnboarding() {
  const username = document.getElementById('uUsername').value.trim();
  const email = document.getElementById('uEmail').value.trim().toLowerCase();
  const name = document.getElementById('uFullName').value.trim().toLowerCase();
  if (!username && !email && !name) return;
  const startDateInput = document.getElementById('uStartDate');
  if (startDateInput && !startDateInput.value) { // đã có sẵn giá trị -> không tự ghi đè
    const { candidates } = await findStartDateCandidates(username, email, name);
    // Giữa lúc chờ fetch, admin có thể đã tự gõ tay ô này (hoặc rời khỏi form) — kiểm tra lại .value
    // trước khi gán, đúng tinh thần "không tự ghi đè" đã có, tránh ghi đè giá trị vừa gõ xong trong lúc
    // chờ.
    if (candidates.length === 1 && !startDateInput.value) startDateInput.value = candidates[0].startDate;
  }
  // Email/Số điện thoại (MỚI 12/2026, theo yêu cầu người dùng "cho phép đồng bộ phần email và phần số
  // điện thoại từ nhân sự sang phân quyền") — CÙNG 1 lượt rời ô Họ Tên/Email, tự điền thêm 2 field này
  // nếu khớp đúng 1 Hồ Sơ Nhân Sự RÕ RÀNG, xem autoFillContactFromHrProfile() ngay dưới.
  await autoFillContactFromHrProfile(username, name);
}

// findEmployeeContactCandidates(username, name) — MỚI 12/2026, theo yêu cầu người dùng "cho phép đồng
// bộ phần email và phần số điện thoại từ nhân sự sang phân quyền". Dùng CHUNG cache thư mục nhân viên
// với findEmployeeProfileStartDateCandidates() ở trên (loadStartDateDirectoryCache(), đã có sẵn
// workEmail/contactPhone từ GET /api/hr-profile/employee-directory) nhưng khớp ĐỘC LẬP — KHÔNG đòi
// joinDateAtHcrc (hồ sơ có thể có Email/SĐT mà chưa có Ngày Vào Làm, không liên quan nhau), và KHÔNG
// khớp theo Email đã gõ (khác findEmployeeProfileStartDateCandidates() — Email chính là field ĐANG
// ĐƯỢC điền ở đây, dùng nó để tự tra ngược lại chính nó không có ý nghĩa cho người dùng MỚI chưa có tài
// khoản nào liên kết). Khớp theo username (đang Sửa 1 tài khoản đã có) HOẶC Họ Tên (đang tạo tài khoản
// MỚI cho người đã có sẵn Hồ Sơ Nhân Sự — nhập tay/import Excel trước, tạo tài khoản sau).
async function findEmployeeContactCandidates(username, name) {
  const directory = await loadStartDateDirectoryCache();
  return directory.filter(d => {
    if (!d.workEmail && !d.contactPhone) return false;
    if (username && d.username === username) return true;
    if (!name) return false;
    const linkedUser = d.username ? (DB.users || []).find(u => u.username === d.username) : null;
    const dName = (linkedUser?.name || d.fullName || '').trim().toLowerCase();
    return dName === name;
  }).map(d => ({ employeeCode: d.employeeCode, fullName: d.fullName, workEmail: d.workEmail, contactPhone: d.contactPhone }));
}

// autoFillContactFromHrProfile(username, name) — im lặng hoàn toàn (không alert), CHỈ điền khi khớp
// ĐÚNG 1 Hồ Sơ Nhân Sự RÕ RÀNG, và CHỈ điền từng ô CÒN TRỐNG (Email/SĐT ĐỘC LẬP nhau — có thể đã biết
// Email nhưng chưa biết SĐT hoặc ngược lại) — không bao giờ ghi đè giá trị admin đã tự gõ/đã có sẵn lúc
// Sửa 1 tài khoản cũ.
async function autoFillContactFromHrProfile(username, name) {
  const emailInput = document.getElementById('uEmail');
  const phoneInput = document.getElementById('uPhone');
  if ((!emailInput || emailInput.value) && (!phoneInput || phoneInput.value)) return; // cả 2 đã có sẵn
  if (!username && !name) return;
  const candidates = await findEmployeeContactCandidates(username, name);
  if (candidates.length !== 1) return;
  const picked = candidates[0];
  if (emailInput && !emailInput.value && picked.workEmail) emailInput.value = picked.workEmail;
  if (phoneInput && !phoneInput.value && picked.contactPhone) phoneInput.value = picked.contactPhone;
}

// suggestContactFromHrProfile() — nút bấm tay "📋 Tìm Trong Hồ Sơ NS (nếu chưa tự điền)", dùng khi
// autoFillContactFromHrProfile() ở trên không tự tìm được (0 hoặc nhiều hồ sơ cùng khớp Họ Tên) hoặc khi
// admin muốn tìm/ghi đè lại CÓ CHỦ Ý (nút này KHÔNG tự chặn khi ô đã có giá trị, khác bản tự động).
async function suggestContactFromHrProfile() {
  const username = document.getElementById('uUsername').value.trim();
  const name = document.getElementById('uFullName').value.trim().toLowerCase();
  if (!username && !name) return alert('Vui lòng nhập Tên đăng nhập hoặc Họ và Tên trước để tìm đúng Hồ Sơ Nhân Sự.');
  const candidates = await findEmployeeContactCandidates(username, name);
  if (!candidates.length) return alert('Không tìm thấy Hồ Sơ Nhân Sự nào khớp Tên đăng nhập/Họ Tên đã nhập có sẵn Email hoặc Số điện thoại.');
  const apply = (picked) => {
    if (picked.workEmail) document.getElementById('uEmail').value = picked.workEmail;
    if (picked.contactPhone) document.getElementById('uPhone').value = picked.contactPhone;
  };
  if (candidates.length === 1) {
    apply(candidates[0]);
    alert(`✅ Đã điền Email/Số điện thoại từ Hồ Sơ Nhân Sự [${candidates[0].employeeCode}].`);
    return;
  }
  const pickList = candidates.map((p, idx) => `${idx + 1}. ${p.fullName} (${p.employeeCode}) — ${p.workEmail || '(chưa có email)'} / ${p.contactPhone || '(chưa có SĐT)'}`).join('\n');
  const choice = parseInt(prompt(`Có ${candidates.length} hồ sơ khớp — nhập số thứ tự cần lấy:\n${pickList}`) || '', 10);
  const picked = candidates[choice - 1];
  if (picked) apply(picked);
}

// Gợi ý "Ngày Vào Làm Việc" từ Onboarding/Hồ Sơ Nhân Sự đã có (10/2026, theo phân tích đã xác nhận với
// người dùng; mở rộng thêm nguồn Hồ Sơ Nhân Sự 11/2026) — nút bấm tay, dùng khi autoFillStartDateFromOnboarding()
// ở trên không tự tìm được (0 hoặc nhiều hồ sơ cùng khớp) hoặc khi admin muốn tìm/ghi đè lại CÓ CHỦ Ý
// (nút này KHÔNG tự chặn khi ô đã có giá trị, khác bản tự động). Khớp theo Tên đăng nhập (nếu đang Sửa 1
// tài khoản đã có)/Email/Họ Tên đã điền ở phần trên form.
async function suggestStartDateFromOnboarding() {
  const username = document.getElementById('uUsername').value.trim();
  const email = document.getElementById('uEmail').value.trim().toLowerCase();
  const name = document.getElementById('uFullName').value.trim().toLowerCase();
  if (!username && !email && !name) return alert('Vui lòng nhập Email hoặc Họ và Tên trước để tìm đúng hồ sơ Onboarding/Nhân Sự.');
  const { candidates, source } = await findStartDateCandidates(username, email, name);
  if (!candidates.length) return alert('Không tìm thấy quy trình Onboarding hoặc Hồ Sơ Nhân Sự nào khớp Tên đăng nhập/Email/Họ Tên đã nhập.');
  if (candidates.length === 1) {
    document.getElementById('uStartDate').value = candidates[0].startDate;
    alert(`✅ Đã điền Ngày Vào Làm Việc = ${candidates[0].startDate} (lấy từ ${source} [${candidates[0].employeeCode}]).`);
    return;
  }
  const pickList = candidates.map((p, idx) => `${idx + 1}. ${p.fullName} (${p.employeeCode}) — ${p.startDate}`).join('\n');
  const choice = parseInt(prompt(`Có ${candidates.length} hồ sơ ${source} khớp — nhập số thứ tự cần lấy:\n${pickList}`) || '', 10);
  const picked = candidates[choice - 1];
  if (picked) document.getElementById('uStartDate').value = picked.startDate;
}

// syncHrFieldsOnEditOpen(user) — MỚI (12/2026, theo phản hồi TRỰC TIẾP người dùng kèm ảnh chụp form Sửa
// 1 tài khoản: "tôi đang yêu cầu nếu tôi không nhập thì lấy tự động từ hồ sơ nhân sự hoặc onboarding sau
// giờ chưa tự động? ... cho tôi thêm một chức năng cập nhật ngày vào, email và số điện thoại từ hồ sơ
// nhân sự (nếu trường nào đang trống thì cho phép cập nhật, trường nào có rồi thì phải hỏi để nếu ghi đè
// thì ghi, không thì thôi)"). Gốc rễ ĐÚNG như người dùng nghi ngờ: autoFillStartDateFromOnboarding()/
// autoFillContactFromHrProfile() ở trên CHỈ chạy qua data-op-change gắn trên #uFullName/#uEmail — nghĩa
// là CHỈ kích hoạt khi admin TỰ GÕ vào 2 ô đó (sự kiện "change" thật của trình duyệt). editUser() (module-
// admin-userstaging.js) populate form bằng JS (`input.value = ...`) khi mở Sửa 1 tài khoản ĐÃ CÓ sẵn —
// gán giá trị bằng JS KHÔNG bắn sự kiện "change", nên 2 hàm tự động trên không bao giờ chạy trong tình
// huống phổ biến nhất (mở Sửa 1 người dùng cũ). Hàm này gọi RIÊNG ngay sau khi editUser() populate xong
// form — dùng LẠI đúng 2 nguồn tra cứu đã có (findEmployeeContactCandidates/findStartDateCandidates),
// nhưng khác autoFill*() ở điểm người dùng vừa yêu cầu: ô ĐÃ có giá trị KHÁC với gợi ý tìm được thì hỏi 1
// lần (gộp chung mọi trường lệch vào 1 hộp thoại, không hỏi riêng từng trường) thay vì bỏ qua im lặng.
async function syncHrFieldsOnEditOpen(user) {
  const emailInput = document.getElementById('uEmail');
  const phoneInput = document.getElementById('uPhone');
  const startDateInput = document.getElementById('uStartDate');
  if (!emailInput || !phoneInput || !startDateInput) return;
  const username = user.username || '';
  const name = (user.name || '').trim().toLowerCase();
  const email = (user.email || '').trim().toLowerCase();

  const [contactCandidates, startDateResult] = await Promise.all([
    findEmployeeContactCandidates(username, name),
    findStartDateCandidates(username, email, name)
  ]);
  // Guard: admin có thể đã chuyển sang Sửa người KHÁC (hoặc đóng form) trong lúc đang chờ 2 lượt fetch ở
  // trên — bỏ qua nếu form không còn đúng đang hiện username này nữa (CÙNG guard đã dùng ở editUser()).
  if (document.getElementById('uUsername')?.value !== username) return;

  const contact = contactCandidates.length === 1 ? contactCandidates[0] : null;
  const startDateCandidate = startDateResult.candidates.length === 1 ? startDateResult.candidates[0] : null;

  const changes = []; // {input, label, oldValue, newValue} — CHỈ các trường ĐÃ có giá trị KHÁC gợi ý
  const applyOrQueue = (input, label, newValue) => {
    if (!newValue) return;
    const current = (input.value || '').trim();
    if (!current) { input.value = newValue; return; } // trống -> tự điền luôn, không cần hỏi gì cả
    if (current === String(newValue).trim()) return; // đã đúng sẵn -> không có gì để hỏi
    changes.push({ input, label, oldValue: current, newValue });
  };
  if (contact) {
    applyOrQueue(emailInput, 'Email', contact.workEmail);
    applyOrQueue(phoneInput, 'Số điện thoại', contact.contactPhone);
  }
  if (startDateCandidate) applyOrQueue(startDateInput, 'Ngày Vào Làm Việc', startDateCandidate.startDate);

  if (!changes.length) return;
  const lines = changes.map(c => `- ${c.label}: "${c.oldValue}" → "${c.newValue}"`).join('\n');
  const ok = confirm(`Hồ Sơ Nhân Sự/Onboarding đang có dữ liệu KHÁC với các trường sau của tài khoản này:\n\n${lines}\n\nGhi đè theo Hồ Sơ Nhân Sự/Onboarding?`);
  if (ok) changes.forEach(c => { c.input.value = c.newValue; });
}

function readUserFormState() {
  const editId = document.getElementById('editUserId').value;
  const username = document.getElementById('uUsername').value.trim();
  const pass = document.getElementById('uPassword').value.trim();
  const pin = document.getElementById('uPin').value.trim();
  const name = document.getElementById('uFullName').value.trim();
  const email = document.getElementById('uEmail').value.trim();
  const phone = document.getElementById('uPhone').value.trim();
  const posType = document.getElementById('uPosType').value;
  const title0 = document.getElementById('uJobTitle'); if (title0.value) title0.value = spellName(title0.value, getPosTypeJobTitles(posType)); // gõ sai chữ hoa, chữ thường thì lấy đúng chữ trong danh mục
  const dept = posType === 'STORE' ? spellName(document.getElementById('uStore').value, DB.stores)
    : posType === 'HO' ? spellName(document.getElementById('uDept').value, DB.depts)
    : document.getElementById('uCustomLocation')?.value || '';
  // Khối/Ban + Phòng Ban (10/2026, xác nhận người dùng): CẢ HAI được phép để trống ở Vị Trí HO — khác
  // Siêu Thị/Địa Điểm (Vị Trí tự thêm) vẫn giữ nguyên bắt buộc như trước.
  if (!dept && posType !== 'HO') {
    const label = posType === 'STORE' ? 'Siêu Thị' : `Địa Điểm (${getPosTypeLabel(posType)})`;
    alert(`Vui lòng chọn ${label}!`);
    return null;
  }
  // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — rà soát <select> danh mục dài): uDept/uStore chuyển
  // từ <select> (chỉ chọn đúng tên có thật, không gõ tự do được) sang ô tìm-kiếm-gõ-chọn "sdd*" (gõ tự
  // do + chọn gợi ý) — khác hẳn các ô sdd khác đã vá đợt này (Onboarding/Ngân Sách đều có server đối
  // chiếu catalog thật, lib/createValidation.js), user.dept KHÔNG được server đối chiếu catalog nào, nên
  // PHẢI tự chặn ở đây để giữ nguyên bảo đảm "chỉ lưu đúng tên Phòng Ban/Siêu Thị có thật" mà <select> cũ
  // vốn có sẵn — tránh gõ nhầm/gõ bừa lưu thẳng vào hồ sơ, lệch khỏi Danh Mục Phòng Ban/Siêu Thị thật.
  if (posType === 'HO' && dept && !(DB.depts || []).includes(dept)) {
    alert('Phòng Ban không hợp lệ — vui lòng gõ và chọn đúng 1 gợi ý từ danh sách.');
    return null;
  }
  if (posType === 'STORE' && dept && !(DB.stores || []).includes(dept)) {
    alert('Siêu Thị không hợp lệ — vui lòng gõ và chọn đúng 1 gợi ý từ danh sách (hoặc bấm "+" để thêm siêu thị mới).');
    return null;
  }
  const khoiBan = posType === 'HO' ? (document.getElementById('uKhoiBan')?.value || '') : '';
  if (!isUserFormJobTitleValid()) {
    alert('Chức Danh không hợp lệ — vui lòng gõ và chọn đúng 1 gợi ý từ danh sách, hoặc để trống.');
    return null;
  }
  syncUserPermGroups(); // phòng khi nhóm/chức danh đổi mà form chưa kịp vẽ lại
  const jobTitle = document.getElementById('uJobTitle').value || null;
  const secondaryPositions = getMultiSelectValues('uSecondaryPositionsMultiSelect').map(decodeWfPositionPair).filter(Boolean);
  const nghiepVuExtraKeys = getMultiSelectValues('uNghiepVuExtraKeysMultiSelect');
  const reportExtraKeys = getMultiSelectValues('uReportExtraKeysMultiSelect');
  const isDriver = !!document.getElementById('uIsDriver')?.checked;
  // Số Phiên Đăng Nhập Đồng Thời Tối Đa (11/2026, theo yêu cầu người dùng) — để trống = dùng mặc định hệ
  // thống (1, server tự áp dụng — xem getMaxConcurrentSessions() ở lib/auth.js). Validate sơ bộ ở client
  // (server vẫn xác minh lại ở prepareUsersForSave(), routes/data.js) — số nguyên 1-20, tránh gõ nhầm số
  // âm/số khổng lồ vô nghĩa.
  const maxConcurrentSessionsRaw = document.getElementById('uMaxConcurrentSessions')?.value?.trim() || '';
  let maxConcurrentSessions;
  if (maxConcurrentSessionsRaw) {
    const n = parseInt(maxConcurrentSessionsRaw, 10);
    if (!Number.isFinite(n) || n < 1 || n > 20 || String(n) !== maxConcurrentSessionsRaw) {
      alert('Số Phiên Đăng Nhập Đồng Thời Tối Đa phải là số nguyên từ 1 đến 20 (hoặc để trống để dùng mặc định).');
      return null;
    }
    maxConcurrentSessions = n;
  } else {
    maxConcurrentSessions = undefined;
  }
  const startDate = document.getElementById('uStartDate').value || '';
  const groupIds = currentEditingUserGroupIds();

  // Nếu gán vào (một hoặc nhiều) nhóm phân quyền: khối checkbox trên form KHÔNG còn bị khoá, cho phép
  // tick thêm/bớt tuỳ chỉnh riêng trên nền quyền GỘP của các nhóm (xem mergeGroupsBasePerms()). Chỉ lưu
  // lại PHẦN KHÁC BIỆT so với nền đó (permOverrides), không lưu y nguyên toàn bộ như trước — nhờ vậy
  // khi 1 trong các nhóm đổi quyền sau này (savePermGroup()) vẫn tự động cập nhật đúng cho người này mà
  // không mất phần tuỳ chỉnh riêng.
  // LỖI ĐÃ VÁ (11/2026, người dùng báo "tích quyền tay cho 1 user xong lưu lại, quyền tự mất mà không
  // báo lỗi gì"): `groups` trước đây CHỈ tính từ `groupIds` (nhóm admin TƯỜNG MINH tick ở picker) — bỏ
  // sót trường hợp Chức Danh/Vị Trí Kiêm Nhiệm của user KHỚP tiêu chí "phân quyền theo chức danh" của 1
  // Nhóm Phân Quyền (jobTitleGroupIds, TỰ ĐỘNG, không cần admin tick picker) mà server LUÔN tính thêm ở
  // recomputeEffectivePerms() (lib/permGroupMerge.js — effectiveGroupIds = explicit HỢP auto-matched).
  // Khi đó basePerms ở ĐÂY tính SAI (null hoặc thiếu nhóm khớp chức danh) trong khi server tính ĐÚNG (có
  // nhóm đó) — permOverrides gửi lên (diff so với basePerms SAI) không khớp basePerms THẬT server dùng,
  // khiến `mergePermsServer(basePerms THẬT, permOverrides SAI)` làm MẤT quyền admin vừa tích tay mà
  // không có cảnh báo nào (lưu vẫn báo thành công). Tính thêm autoGroupIds NGAY TẠI ĐÂY (cùng thuật toán
  // userMatchesPermGroupJobTitles() đã dùng ở module-admin-permgroups.js) rồi HỢP với groupIds tường
  // minh — mirror ĐÚNG effectiveGroupIds của recomputeEffectivePerms(), để permOverrides tính đúng ngay
  // từ phía client, khớp basePerms thật server sẽ dùng.
  const autoGroupIds = (DB.permGroups || [])
    .filter(g => userMatchesPermGroupJobTitles({ jobTitle, secondaryPositions }, g.jobTitles))
    .map(g => g.id);
  const effectiveGroupIds = [...new Set([...groupIds, ...autoGroupIds])];
  const groups = effectiveGroupIds.map(id => DB.permGroups.find(g => g.id === id)).filter(Boolean);
  // LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): DB.permGroups KHÔNG được tự di trú + tự lưu ngầm như DB.users
  // (xem initDatabase()) — g.perms RAW có thể còn thiếu hẳn 1 số field MỚI mà chỉ suy diễn được từ field
  // cũ (operationOrderReceiptManageHO/Store, checklistExecute/checklistAtvstpExecute/checklistAtvstpReportView,
  // xem migrateLegacyPerms() ở core.js). Di trú NGAY TRƯỚC khi gộp làm basePerms để diffPerms() so sánh
  // đúng — không còn khoảng trống khiến giá trị suy diễn (hiện sẵn trên checkbox do populatePermsForm()
  // đọc) bị coi "khác" base rồi đóng băng sai vào permOverrides dù admin không đụng tới checkbox đó.
  const basePerms = groups.length ? effectiveGroupBasePerms(groups) : null;
  const formPerms = collectPermsFromForm();
  // Vừa rời hết nhóm ở lượt sửa này: gửi rõ phần riêng đúng như cây đang hiện. Để null thì máy chủ tự suy từ bản ghi cũ
  // và bỏ mất quyền của nhóm mà admin vừa tick lại để giữ.
  const leftAllGroups = !basePerms && !!userPermForm?.openedWithGroups;
  // Người mới (v33.27) hoặc tạo theo cách mới: ghi rõ phần được cấp riêng, để vào nhóm sau thì module chưa tick không thành khoá riêng.
  const optIn = !editId || !!DB.users.find(u => u.id === parseInt(editId, 10))?.moduleAccessOptIn;
  const permOverrides = basePerms ? diffPerms(formPerms, basePerms) : leftAllGroups || optIn ? standalonePermsAsOverrides(formPerms, optIn) : null;
  const perms = basePerms ? mergePerms(basePerms, permOverrides) : formPerms;

  // Mã PIN kiểm tra sơ bộ ở client (server vẫn xác minh lại) — chỉ ép buộc khi thực sự nhập giá trị
  // mới, để trống = giữ nguyên PIN cũ (khớp hành vi mật khẩu ở trên).
  if (pin && !/^\d{4,}$/.test(pin)) { alert('Mã PIN phải là dãy số, tối thiểu 4 chữ số!'); return null; }
  if (perms.approverAuthLevel === 'PIN' && !editId && !pin) {
    alert('Vui lòng nhập mã PIN cho người dùng mới đang chọn mức xác thực "Yêu cầu nhập mã PIN"!');
    return null;
  }

  return { editId, username, pass, pin, name, email, phone, posType, dept, khoiBan, jobTitle, secondaryPositions, nghiepVuExtraKeys, reportExtraKeys, isDriver, maxConcurrentSessions, startDate, groupIds, perms, permOverrides };
}

// Dựng 1 bản ghi người dùng MỚI từ state đã đọc — dùng chung cho lưu ngay (saveUser()) lẫn thêm vào
// danh sách chờ (addUserToStagingList()). Kiểm tra trùng username với CẢ DB.users lẫn danh sách chờ
// hiện tại (tránh 2 người trong cùng danh sách trùng tên đăng nhập nhau).
function buildNewUserFromState(state) {
  const { username, pass, pin, name, email, phone, posType, dept, khoiBan, jobTitle, secondaryPositions, nghiepVuExtraKeys, reportExtraKeys, isDriver, maxConcurrentSessions, startDate, groupIds, perms, permOverrides } = state;
  if (!pass) { alert('Vui lòng nhập mật khẩu cho người dùng mới!'); return null; }
  if (DB.users.some(u => u.username === username)) { alert('Tên đăng nhập đã tồn tại!'); return null; }
  if (pendingNewUsers.some(u => u.username === username)) { alert('Tên đăng nhập đã có trong danh sách chờ lưu!'); return null; }
  return {
    id: Date.now() + pendingNewUsers.length,
    username, pass, ...(pin && { pin }), name, email, phone, posType, dept, khoiBan, jobTitle, secondaryPositions, nghiepVuExtraKeys, reportExtraKeys, isDriver, maxConcurrentSessions, startDate, perms, groupIds, permOverrides, moduleAccessOptIn: true
  };
}

// syncUserPatch(patchUser) — lưu/tạo ĐÚNG 1 người dùng (11/2026, theo yêu cầu người dùng "sao cho tôi
// phân quyền cho nhanh" — màn "Sửa 1 Người Dùng" trước đây gửi NGUYÊN CẢ DB.users lên server mỗi lần
// lưu, dù chỉ sửa 1 người, vừa chậm (payload lớn theo tổng số nhân viên) vừa hay báo "vừa bị người khác
// thay đổi" GIẢ vì so phiên bản của CẢ danh sách — xem routes/data.js nhánh isUsersPatchMode). CHỈ dùng
// cho saveUser() (sửa/tạo 1 người từ form) — KHÔNG đổi 13 nơi khác đang gọi syncStorage('users', ...)
// (Nhập Excel, Gán Nhóm hàng loạt, Nhập Ma Trận Phân Quyền, Đặt Lại Mật Khẩu Hàng Loạt...), những luồng
// đó bản chất đã đụng NHIỀU người cùng lúc nên giữ nguyên cơ chế cũ, không thêm rủi ro ở phạm vi này.
// Trả về { ok, item, usersVersion } (item = bản ghi THẬT server đã lưu) hoặc null nếu lỗi (alert đã tự
// hiện, cùng khuôn syncStorage()).
async function syncUserPatch(patchUser) {
  // mustChangePassword PHẢI loại khỏi payload gửi lên — CÙNG LÝ DO/KHUÔN syncStorageOnce() (core.js) đã
  // làm cho đường mảng cũ: field này do SERVER tự quản lý hoàn toàn (đặt true khi admin gõ mật khẩu tạm
  // mới, gỡ khi chính user đó tự đổi mật khẩu — PATCH /api/auth/me), nhưng vẫn GIỮ LẠI trong GET /api/data
  // để hiện badge "Chưa đổi mật khẩu tạm" — DB.users (và do đó patchUser, tham chiếu thẳng 1 phần tử của
  // nó) có thể đang cầm giá trị CŨ nếu người đó vừa tự đổi mật khẩu ở nơi khác ngay trước lượt lưu này.
  // Gửi kèm giá trị cũ đó sẽ bị prepareUsersForSave() (routes/data.js) tin là admin CHỦ Ý đặt lại — ÂM
  // THẦM khôi phục lại cờ "chưa đổi mật khẩu tạm" đã lỗi thời (LỖI THẬT đã từng xảy ra ở đường mảng cũ,
  // xem chú thích tại syncStorageOnce()). Bỏ hẳn field (để trống = "giữ nguyên") là đủ, khớp đúng thiết
  // kế prepareUsersForSave() đã có sẵn.
  const { mustChangePassword, ...payloadUser } = patchUser;
  try {
    const res = await fetch('/api/data/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ __patchUser: payloadUser })
    });
    if (res.status === 401) { handleSessionExpired(); return null; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(`⚠️ ${body.error || `Lỗi máy chủ (HTTP ${res.status})`}`); return null; }
    return body;
  } catch (err) {
    alert(`⚠️ Không thể kết nối tới máy chủ để lưu: ${err.message}`);
    return null;
  }
}

// syncUsersPatchBatch(changedUsers) — lưu ĐÚNG những người dùng THẬT SỰ thay đổi, không phải nguyên cả
// DB.users (12/2026, theo yêu cầu người dùng: "phần phân quyền cho nhóm cũng xử lý theo hướng phân
// quyền với user nhé, nó đang hơi chậm" — savePermGroup()/deletePermGroup() ở module-admin-permgroups.js
// TRƯỚC ĐÂY gửi NGUYÊN CẢ danh sách toàn công ty mỗi khi sửa/xoá 1 Nhóm Phân Quyền, dù thực tế chỉ các
// THÀNH VIÊN LIÊN QUAN tới đúng nhóm đó thay đổi — CÙNG GỐC RỄ "chậm" đã vá cho syncUserPatch() ở trên,
// chỉ khác: 1 nhóm có thể ảnh hưởng NHIỀU người cùng lúc nên cần gửi 1 MẢNG thay vì 1 object). Gửi
// { __patchUsers: [...] } — xem nhánh isUsersPatchMode ở routes/data.js (CHUNG khoá-đọc-mới-nhất-rồi-ghi
// + prepareUsersForSave() với __patchUser, không viết lại logic nghiệp vụ). Trả về { ok, items,
// usersVersion } (items = CÁC bản ghi THẬT server đã lưu) hoặc null nếu lỗi (alert đã tự hiện).
async function syncUsersPatchBatch(changedUsers) {
  if (!changedUsers || !changedUsers.length) return { ok: true, items: [] };
  // Cùng lý do loại mustChangePassword ở syncUserPatch() ngay trên — áp dụng cho TỪNG người trong mảng.
  const payloadUsers = changedUsers.map(({ mustChangePassword, ...rest }) => rest);
  try {
    const res = await fetch('/api/data/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ __patchUsers: payloadUsers })
    });
    if (res.status === 401) { handleSessionExpired(); return null; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { alert(`⚠️ ${body.error || `Lỗi máy chủ (HTTP ${res.status})`}`); return null; }
    return body;
  } catch (err) {
    alert(`⚠️ Không thể kết nối tới máy chủ để lưu: ${err.message}`);
    return null;
  }
}

async function saveUser(e) {
  e.preventDefault();
  if (permFormMode === 'GROUP') return savePermGroup(e); // form đang ở chế độ Nhóm — xem savePermGroup()

  const state = readUserFormState();
  if (!state) return;
  const { editId, username, pass, pin, name, email, phone, posType, dept, khoiBan, jobTitle, secondaryPositions, nghiepVuExtraKeys, reportExtraKeys, isDriver, maxConcurrentSessions, startDate, groupIds, perms, permOverrides } = state;
  if (!confirmEmptyModules(perms)) return;

  // Chụp lại nguyên trạng DB.users TRƯỚC khi sửa trực tiếp trong mảng bên dưới — nếu server từ chối
  // lưu (409/400), phục hồi lại đúng bằng bản chụp này rồi render lại, tránh để "user"/DB.users bị sửa
  // dở trong bộ nhớ trình duyệt (đã đổi nhưng chưa từng được server chấp nhận) mà giao diện không hề
  // phản ánh đúng cho tới lần tải lại trang tiếp theo.
  const usersSnapshot = JSON.parse(JSON.stringify(DB.users));
  let savedUserId = editId ? parseInt(editId, 10) : null;
  // patchUser (11/2026, tối ưu màn "Sửa 1 Người Dùng" — theo yêu cầu người dùng "sao cho tôi phân quyền
  // cho nhanh") — tham chiếu ĐÚNG 1 bản ghi vừa sửa/tạo trong vòng lặp dưới đây, để gửi lên server qua
  // syncUserPatch() thay vì nguyên cả DB.users (xem chú thích đầy đủ tại hàm đó + routes/data.js
  // isUsersPatchMode).
  let patchUser = null;

  if (editId) {
    const user = DB.users.find(u => u.id === parseInt(editId, 10));
    if (user) {
      patchUser = user;
      // LỖI THẬT đã vá (10/2026, theo báo cáo người dùng "sửa 1 người dùng để cập nhật thông tin thì
      // không đăng nhập được"): #uUsername (ô "Tên đăng nhập") KHÔNG hề bị khoá khi đang SỬA người dùng
      // đã có sẵn — khác PIN/mật khẩu ở dưới vốn "để trống = giữ nguyên", ô này LUÔN gửi thẳng giá trị
      // đang gõ, nên chỉ cần chạm nhầm/bàn phím điện thoại tự sửa 1 ký tự (viết hoa chữ đầu...) trong lúc
      // admin đang cập nhật CÁC Ô KHÁC (SĐT/phòng ban...) là tên đăng nhập bị đổi ÂM THẦM — server so
      // đúng-sai username phân biệt HOA/thường tuyệt đối (routes/auth.js), nhân viên gõ đúng mật khẩu cũ
      // vẫn bị báo "Tài khoản hoặc mật khẩu không chính xác" vì không còn tài khoản nào tên cũ nữa. Nay
      // hỏi xác nhận rõ ràng nếu tên đăng nhập THẬT SỰ đổi so với bản đang lưu (không hỏi khi giữ nguyên,
      // không làm phiền các lượt sửa thông tin bình thường) — admin có thể Huỷ để sửa lại đúng tên cũ nếu
      // đây là chạm nhầm, hoặc OK nếu THẬT SỰ muốn đổi tên đăng nhập của người này.
      if (user.username !== 'admin' && username !== user.username) {
        const confirmed = confirm(`⚠️ Tên đăng nhập đang đổi từ "${user.username}" thành "${username}" — người dùng này sẽ phải dùng tên đăng nhập MỚI ("${username}") ở lần đăng nhập tiếp theo, tên cũ sẽ KHÔNG còn dùng được nữa.\n\nBấm OK nếu bạn THẬT SỰ muốn đổi tên đăng nhập, hoặc Huỷ để sửa lại đúng tên cũ (nếu chỉ là gõ nhầm).`);
        if (!confirmed) return;
      }
      // LỚP VÁ THỨ 2 (11/2026, RẤT NGHIÊM TRỌNG — người dùng báo "tôi dùng quyền admin, sửa quyền của
      // tôi, add vào 1 nhóm quyền khác, thì bị mất quyền admin luôn, mấy lần rồi"): gốc rễ đã vá ở
      // onUserPermGroupsChange() (module-admin-permgroups.js — populatePermsForm() vẽ lại cây theo quyền
      // nền của Nhóm vừa tick, ÂM THẦM bỏ tick checkbox Admin nếu Nhóm không có admin:true). Lớp này là
      // LƯỚI AN TOÀN BỔ SUNG, phòng mọi đường khác (hiện tại hoặc về sau) cũng có thể vô tình làm
      // perms.admin rơi về false — tài khoản "admin" gốc đã được khoá cứng tuyệt đối (isProtectedAdminAccount
      // ngay dưới), nhưng MỌI tài khoản admin KHÁC (dùng tên riêng, không phải "admin") không có lớp khoá
      // đó. Hỏi xác nhận TƯỜNG MINH ngay khi phát hiện 1 tài khoản ĐANG LÀ ADMIN sắp MẤT quyền Admin sau
      // khi lưu — admin có thể Huỷ để tích lại "👑 Quản Trị Viên (Admin)" trước khi lưu, hoặc OK nếu
      // THẬT SỰ cố ý gỡ quyền Admin của tài khoản này (đổi chức vụ, nghỉ quản trị...).
      if (user.username !== 'admin' && user.perms?.admin === true && !perms?.admin) {
        const confirmed = confirm(`⚠️ Tài khoản "${user.username}" (${user.name}) ĐANG LÀ QUẢN TRỊ VIÊN (Admin) — sau khi lưu sẽ MẤT quyền Admin (có thể do vừa gán/đổi Nhóm Phân Quyền không có quyền Admin).\n\nBấm Huỷ để tích lại "👑 Quản Trị Viên (Admin)" nếu đây KHÔNG phải ý định của bạn, hoặc OK nếu bạn THẬT SỰ muốn gỡ quyền Admin của tài khoản này.`);
        if (!confirmed) return;
      }
      // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Hệ Thống/Admin/Cấu Hình", mức Cao): 3 dòng ép quyền bên
      // dưới trước đây so theo `username` — tức tên MỚI vừa gõ trong form — nên chỉ cần đổi tên tài
      // khoản admin gốc ngay trong CÙNG lượt lưu là bỏ qua được hoàn toàn lớp khoá này (và ngược lại,
      // ai tự đổi tên mình thành "admin" sẽ tự được phong toàn quyền). Phải xét theo bản ghi ĐANG LƯU
      // trong DB (user.username, đọc TRƯỚC khi gán tên mới), khớp đúng cách server chốt chặn thật theo
      // prior.username (routes/data.js prepareUsersForSave()) — server cũng khoá luôn việc đổi tên tài
      // khoản gốc, nên ở đây giữ nguyên username cũ để giao diện không hiển thị lệch với dữ liệu thật.
      const isProtectedAdminAccount = user.username === 'admin';
      user.username = isProtectedAdminAccount ? 'admin' : username;
      // Để trống ô mật khẩu/PIN khi sửa = giữ nguyên giá trị hiện tại (server không bao giờ gửi mật
      // khẩu/PIN thật về trình duyệt để hiển thị lại, nên chỉ gửi khi admin thực sự nhập giá trị mới).
      if (pass) user.pass = pass;
      if (pin) user.pin = pin; else delete user.pin;
      user.name = name;
      user.email = email;
      user.phone = phone;
      user.posType = posType;
      user.dept = dept;
      user.khoiBan = khoiBan;
      user.jobTitle = jobTitle;
      user.secondaryPositions = secondaryPositions;
      user.nghiepVuExtraKeys = nghiepVuExtraKeys;
      user.reportExtraKeys = reportExtraKeys;
      user.isDriver = isDriver;
      user.maxConcurrentSessions = maxConcurrentSessions;
      user.startDate = startDate;
      // Tài khoản "admin" luôn toàn quyền, không cho sửa qua form (khối cây phân quyền đã bị khoá ở
      // editUser() khi mở form sửa đúng tài khoản này) — ép lại đây phòng trường hợp form vẫn đọc được
      // giá trị khác đi (vd DevTools bỏ qua thuộc tính disabled); server cũng ép lại lần nữa khi ghi
      // (routes/data.js) nên đây chỉ là lớp phòng vệ bổ sung, không phải chốt chặn duy nhất.
      user.perms = isProtectedAdminAccount ? { admin: true } : perms;
      user.groupIds = isProtectedAdminAccount ? [] : groupIds;
      user.permOverrides = isProtectedAdminAccount ? null : permOverrides;
    }
  } else {
    // Tạo mới ngay lập tức, lưu 1 người — nếu muốn gộp nhiều người rồi lưu 1 lần, dùng "+ Thêm Vào
    // Danh Sách" / "Lưu Tất Cả Danh Sách" (xem addUserToStagingList()/commitPendingNewUsers()).
    const newUser = buildNewUserFromState(state);
    if (!newUser) return;
    DB.users.push(newUser);
    savedUserId = newUser.id;
    patchUser = newUser;
  }

  // Chờ server xác nhận đã lưu thật rồi mới báo thành công/dọn form — trước đây gọi syncStorage() rồi
  // báo "✅ Đã lưu..." và render lại danh sách NGAY LẬP TỨC (không đợi phản hồi), nên nếu server từ
  // chối sau đó (409 xung đột phiên bản, hoặc 400 "hệ thống sẽ không còn admin nào") người dùng đã
  // thấy thông báo thành công + giao diện coi như đã lưu xong, chỉ có thêm 1 alert lỗi hiện SAU đó gây
  // rối chứ không sửa lại được ấn tượng sai ban đầu.
  // syncUserPatch() (11/2026, THAY cho syncStorage('users', {usersBaseline})) — gửi ĐÚNG 1 bản ghi thay
  // vì nguyên cả danh sách toàn công ty, server tự khoá-đọc-mới-ghi an toàn (không cần If-Match) nên
  // KHÔNG còn báo "vừa bị người khác thay đổi" GIẢ cho đúng thao tác này nữa — xem routes/data.js.
  const result = await syncUserPatch(patchUser);
  if (!result) {
    DB.users = usersSnapshot;
    renderUsers();
    return;
  }
  // Thay đúng bản ghi vừa lưu bằng bản THẬT server trả về (có thể đã hash mật khẩu/PIN mới, tự tính lại
  // quyền theo Nhóm Phân Quyền, áp giá trị mặc định maxConcurrentSessions...) — giữ DB.users khớp đúng
  // với CSDL, không chỉ dựa vào bản tạm phía trình duyệt vừa gửi lên.
  if (result.item) {
    const idx = DB.users.findIndex(u => u.id === patchUser.id);
    if (idx !== -1) DB.users[idx] = result.item;
  }
  if (result.usersVersion) DB._versions.users = result.usersVersion;
  logSystemAction('USER_MGM', 'SAVE_USER', `Lưu thông tin người dùng [${username}]`, 'SUCCESS', username);
  alert('✅ Đã lưu thông tin người dùng và phân quyền!');
  // Còn người trong danh sách chờ thì giữ form để nhập/lưu tiếp.
  if (pendingNewUsers.length) resetUserForm(); else cancelPermFormEdit();
  renderUsers();
  renderPermGroupsList();

  // Chớp sáng đúng dòng vừa lưu trong bảng — sau khi bấm "OK" ở alert() trên, admin quay lại màn hình
  // dài (nhiều người dùng) dễ mất dấu vừa sửa/thêm ai; alert() chỉ xác nhận SERVER đã chấp nhận, không
  // chỉ ra TRỰC QUAN đúng dòng nào vừa đổi. Có thể không tìm thấy dòng nếu người này đang ở trang khác/
  // bị bộ lọc ẩn — bỏ qua im lặng, không phải lỗi.
  const rowEl = savedUserId != null ? document.getElementById(`userRow_${savedUserId}`) : null;
  if (rowEl) {
    rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    rowEl.classList.add('admin-row-saved-highlight');
  }
}
