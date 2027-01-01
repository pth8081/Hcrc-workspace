// ==========================================
// 10. ADMIN MANAGEMENT (USER, DEPT, CAT)
// ==========================================
// ===== Cảnh báo TRƯỚC KHI xoá 1 giá trị danh mục dùng chung (Quản Lý Danh Mục) =====
// PHÁT HIỆN (đợt audit chuyên sâu cụm "Hệ Thống/Admin/Cấu Hình", mức Trung bình): xoá 1 giá trị danh
// mục (Phòng Ban/Siêu Thị/Chức Danh/Loại Tài Liệu/Loại Đào Tạo...) KHÔNG kiểm tra tham chiếu ở bất kỳ
// đâu — hồ sơ cũ, cấu hình quy trình theo phòng ban, phạm vi quyền theo phòng ban, tài khoản người
// dùng... đều lưu giá trị này dưới dạng CHUỖI, nên sau khi xoá vẫn còn nguyên tham chiếu treo; và nếu
// sau này tạo lại đúng tên cũ thì toàn bộ cấu hình cũ "sống lại" âm thầm (có thể mở lại quyền/quy
// trình cho một tên trùng lặp mà admin không hề chủ ý). Kiểm tra tham chiếu triệt để cho MỌI danh mục
// là việc lớn, nằm ngoài phạm vi bản vá này — ở đây đưa ra CẢNH BÁO RÕ RÀNG (thay cho hộp thoại
// "Xóa X?" cụt lủn trước đây) để admin biết đúng hệ quả trước khi xác nhận, và nhắc dùng nút "✏️ Sửa"
// (đổi tên CÓ CASCADE qua routes/adminCatalog.js) khi chỉ muốn sửa tên gõ sai.
function confirmCatalogValueDeletion(kindLabel, value, extraNote) {
  return confirm(
    `Xoá ${kindLabel} "${value}"?\n\n` +
    `⚠️ Hệ thống KHÔNG kiểm tra được hết nơi đang dùng giá trị này: hồ sơ đã tạo, cấu hình quy trình/` +
    `phạm vi quyền theo phòng ban, tài khoản người dùng... vẫn giữ nguyên chuỗi "${value}" và sẽ thành ` +
    `tham chiếu treo (không còn chọn lại được trên dropdown). Nếu sau này tạo lại đúng tên cũ, các cấu ` +
    `hình cũ đó sẽ tự động có hiệu lực trở lại.\n\n` +
    `👉 Nếu chỉ muốn ĐỔI TÊN, hãy dùng nút "✏️ Sửa" (đổi tên có cập nhật dây chuyền toàn hệ thống) thay ` +
    `vì xoá rồi tạo lại.${extraNote ? `\n\n${extraNote}` : ''}\n\nVẫn tiếp tục xoá?`
  );
}

// LỖI ĐÃ VÁ (cùng đợt rà soát "F5 mất cấu hình danh mục"): trước đây các hàm dưới đây mutate DB.depts/
// DB.deptAbbrs/DB.deptGroups rồi gọi syncStorage(key) KHÔNG await + KHÔNG rollback khi lưu thất bại
// (409 xung đột/mất mạng) — UI vẫn hiện như đã lưu xong, F5 mới lộ ra chưa hề lưu được. Nay await +
// rollback đúng khuôn addStoreToCatalog()/deleteStore() (đã vá đợt trước) cho cả nhóm depts/deptAbbrs/
// deptGroups.
async function saveDept(e) {
  e.preventDefault();
  const name = spellName(document.getElementById('txtDeptName').value);
  if (catalogNameTaken(name, DB.depts, 'Phòng ban')) return;
  const prevDepts = [...DB.depts];
  DB.depts.push(name);
  const saved = await syncStorage('depts', { baseline: prevDepts });
  if (!saved) { DB.depts = prevDepts; return; }
  logSystemAction('USER_MGM', 'ADD_DEPT', `Thêm phòng ban mới [${name}]`, 'SUCCESS', name);
  document.getElementById('txtDeptName').value = '';
  renderDeptList();
  populateDropdowns();
}

async function deleteDept(name) {
  if (!confirmCatalogValueDeletion('phòng ban', name, 'Viết tắt phòng ban (dùng sinh Mã Tài Liệu) của phòng này cũng bị xoá theo.')) return;
  const prevDepts = [...DB.depts];
  const prevDeptAbbrs = { ...DB.deptAbbrs };
  const prevDeptGroups = DB.deptGroups.map(g => ({ ...g, depts: [...g.depts] }));
  // LỖI ĐÃ VÁ (re-audit lần 3, mức Thấp): xoá Phòng Ban trước đây chỉ dọn DB.deptGroups[].depts[] (Khối/
  // Ban), KHÔNG dọn workflowParticipatingDeptGroups[].depts[] ("Đơn Vị Tham Gia Quy Trình", NHIỀU NHÓM,
  // module-admin-specialperm.js) lẫn workflowParticipatingPositions[] (danh mục cặp {jobTitle, dept}),
  // để lại Phòng Ban đã xoá "ma" trong 2 danh mục cấu hình đó — không gây lỗi crash, chỉ là tên đã xoá
  // vẫn hiện trên UI cấu hình, gây nhầm lẫn cho admin.
  const prevWfDeptGroups = (DB.workflowParticipatingDeptGroups || []).map(g => ({ ...g, depts: [...g.depts] }));
  const prevWfPositions = (DB.workflowParticipatingPositions || []).map(p => ({ ...p }));
  // vppParticipatingDepts ("Phòng Ban Tham Gia VPP", 11/2026) — CÙNG LỚP LỖI đã vá ở
  // workflowParticipatingDeptGroups ngay trên (xoá Phòng Ban để lại tên "ma" trong danh mục cấu hình).
  const prevVppParticipatingDepts = [...(DB.vppParticipatingDepts || [])];
  DB.depts = DB.depts.filter(d => d !== name);
  delete DB.deptAbbrs[name];
  // Khối/Ban (10/2026) — dọn luôn tên Phòng Ban vừa xoá khỏi mọi deptGroups[].depts[] đang gán, tránh
  // hiện "ma" (Phòng Ban đã xoá nhưng vẫn liệt kê là con của 1 Khối/Ban).
  const affectedGroups = DB.deptGroups.filter(g => g.depts.includes(name));
  if (affectedGroups.length) affectedGroups.forEach(g => { g.depts = g.depts.filter(d => d !== name); });
  const affectedWfGroups = (DB.workflowParticipatingDeptGroups || []).filter(g => (g.depts || []).includes(name));
  if (affectedWfGroups.length) affectedWfGroups.forEach(g => { g.depts = g.depts.filter(d => d !== name); });
  const wfPositionsChanged = (DB.workflowParticipatingPositions || []).some(p => p.dept === name);
  if (wfPositionsChanged) DB.workflowParticipatingPositions = (DB.workflowParticipatingPositions || []).filter(p => p.dept !== name);
  const vppParticipatingDeptsChanged = (DB.vppParticipatingDepts || []).includes(name);
  if (vppParticipatingDeptsChanged) DB.vppParticipatingDepts = (DB.vppParticipatingDepts || []).filter(d => d !== name);
  const [savedDepts, savedAbbrs, savedGroups, savedWfGroups, savedWfPositions, savedVppParticipatingDepts] = await Promise.all([
    syncStorage('depts', { baseline: prevDepts }), syncStorage('deptAbbrs', { baseline: prevDeptAbbrs }), affectedGroups.length ? syncStorage('deptGroups', { baseline: prevDeptGroups }) : Promise.resolve(true),
    affectedWfGroups.length ? syncStorage('workflowParticipatingDeptGroups', { baseline: prevWfDeptGroups }) : Promise.resolve(true),
    wfPositionsChanged ? syncStorage('workflowParticipatingPositions', { baseline: prevWfPositions, arrayKeyFn: encodeWfPositionPair }) : Promise.resolve(true),
    vppParticipatingDeptsChanged ? syncStorage('vppParticipatingDepts', { baseline: prevVppParticipatingDepts }) : Promise.resolve(true)
  ]);
  if (!savedDepts || !savedAbbrs || !savedGroups || !savedWfGroups || !savedWfPositions || !savedVppParticipatingDepts) {
    DB.depts = prevDepts; DB.deptAbbrs = prevDeptAbbrs; DB.deptGroups = prevDeptGroups;
    DB.workflowParticipatingDeptGroups = prevWfDeptGroups; DB.workflowParticipatingPositions = prevWfPositions;
    DB.vppParticipatingDepts = prevVppParticipatingDepts;
    renderDeptList(); renderDeptGroupList();
    return;
  }
  logSystemAction('USER_MGM', 'DELETE_DEPT', `Xóa phòng ban [${name}]`, 'SUCCESS', name);
  renderDeptList();
  renderDeptGroupList();
  populateDropdowns();
}

// Viết tắt Phòng ban (dùng sinh Mã Tài Liệu, xem generateDocCode()) — tự suy ra mặc định nếu admin
// chưa từng sửa, áp dụng ngay không cần duyệt.
async function updateDeptAbbr(name, value) {
  const prevAbbrs = { ...DB.deptAbbrs };
  const abbr = (value || '').trim().toUpperCase();
  if (!abbr) delete DB.deptAbbrs[name];
  else DB.deptAbbrs[name] = abbr;
  const saved = await syncStorage('deptAbbrs', { baseline: prevAbbrs });
  if (!saved) { DB.deptAbbrs = prevAbbrs; renderDeptList(); return; }
  logSystemAction('USER_MGM', 'UPDATE_DEPT_ABBR', `Cập nhật viết tắt phòng ban [${name}] = "${abbr}"`, 'SUCCESS', name);
}

function renderDeptList() {
  const ul = document.getElementById('deptList');
  if (!ul) return;
  ul.innerHTML = renderCatalogBulkBarHtml('depts') + DB.depts.map(d => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderCatalogBulkCheckboxHtml('depts', d)}
      <span class="flex-1">${escapeHtml(d)}</span>
      <input value="${escapeHtml(getDeptAbbr(d))}" data-op-change="updateDeptAbbr" data-arg0="'${escapeHtml(d)}'" data-arg-value="1" title="Viết tắt (dùng sinh Mã Tài Liệu)" class="w-16 border rounded px-1 py-0.5 text-center text-[11px] font-mono uppercase">
      <button data-op="renameDept" data-arg0="'${escapeHtml(d)}'" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
      <button data-op="moveDeptToStore" data-arg0="'${escapeHtml(d)}'" title="Chuyển sang Danh Mục Siêu Thị" class="text-orange-600 font-bold hover:underline whitespace-nowrap">Chuyển</button>
      <button data-op="deleteDept" data-arg0="'${escapeHtml(d)}'" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('');
}

// BUG THẬT đã sửa (rà soát theo yêu cầu người dùng "trong danh mục bạn xử lý cho tất cả các danh mục
// đều phải sửa được thay vì phải xóa tạo lại như bây giờ") — trước đây Phòng Ban chỉ sửa được viết tắt
// (ô input inline) và "Chuyển" sang Siêu Thị, KHÔNG có cách nào đổi lại chính TÊN phòng ban nếu gõ sai
// lúc tạo mà không xoá-tạo-lại (mất hết cấu hình quyền/quy trình gắn theo tên đó). Dùng lại ĐÚNG route
// có cascade (routes/adminCatalog.js 'depts', xem lib/catalogRename.js::cascadeDeptRename()).
async function renameDept(name) {
  const ok = await renameCatalogEntryClient('depts', name, 'Danh Mục Phòng Ban');
  if (ok) { renderDeptList(); populateDropdowns(); }
}

// ===== Khối/Ban (DB.deptGroups, 10/2026 — yêu cầu người dùng "thêm cột Khối/Ban trước Phòng Ban, cho
// tạo được Khối/Ban trong danh mục, gán Phòng Ban con") — nhóm CHA của Phòng Ban, dùng để lọc ô "Phòng
// Ban" ở form Người Dùng (uKhoiBan/uDept, xem populateUserDeptOptions() ở core.js) và ở Phân Quyền (xem
// renderDeptCheckboxes() bên dưới). Mảng OBJECT {id, name, depts:[]} — id tự sinh client-side (mirror
// saveCarVehicleType() ở module-dangkyxe.js), KHÔNG có route cascade rename riêng như depts/stores vì
// user.khoiBan lưu THEO id bất biến, không theo tên — đổi tên chỉ là sửa field `name` tại chỗ. =====
async function saveDeptGroup(e) {
  e.preventDefault();
  const name = document.getElementById('txtDeptGroupName').value.trim();
  if (!name) return;
  if (DB.deptGroups.some(g => g.name === name)) return alert('Khối/Ban đã tồn tại!');
  const prevGroups = DB.deptGroups.map(g => ({ ...g, depts: [...g.depts] }));
  const nextId = DB.deptGroups.reduce((max, g) => Math.max(max, g.id || 0), 0) + 1;
  DB.deptGroups.push({ id: nextId, name, depts: [] });
  const saved = await syncStorage('deptGroups', { baseline: prevGroups });
  if (!saved) { DB.deptGroups = prevGroups; return; }
  logSystemAction('USER_MGM', 'ADD_DEPT_GROUP', `Thêm Khối/Ban mới [${name}]`, 'SUCCESS', name);
  document.getElementById('txtDeptGroupName').value = '';
  renderDeptGroupList();
  populateDropdowns();
  refreshPermDeptGroupFilterAfterKhoiBanChange();
}

async function renameDeptGroup(id) {
  const g = DB.deptGroups.find(x => x.id === id);
  if (!g) return;
  const newName = String(prompt(`Nhập tên mới cho Khối/Ban "${g.name}":`, g.name) || '').trim();
  if (!newName || newName === g.name) return;
  if (DB.deptGroups.some(x => x.id !== id && x.name === newName)) return alert('Tên Khối/Ban đã tồn tại!');
  const prevName = g.name;
  const prevGroups = DB.deptGroups.map(x => ({ ...x, depts: [...x.depts] }));
  g.name = newName;
  const saved = await syncStorage('deptGroups', { baseline: prevGroups });
  if (!saved) { g.name = prevName; renderDeptGroupList(); return; }
  logSystemAction('USER_MGM', 'RENAME_DEPT_GROUP', `Đổi tên Khối/Ban → [${newName}]`, 'SUCCESS', newName);
  renderDeptGroupList();
  populateDropdowns();
  refreshPermDeptGroupFilterAfterKhoiBanChange();
}

async function deleteDeptGroup(id) {
  const g = DB.deptGroups.find(x => x.id === id);
  if (!g) return;
  if (!confirm(`Xoá Khối/Ban "${g.name}"?\n\nNgười dùng/màn Phân Quyền đang lọc theo Khối này sẽ tự coi như "để trống" (hiện lại toàn bộ Phòng Ban) — KHÔNG xoá Phòng Ban con, chỉ mất liên kết nhóm.`)) return;
  const prevGroups = DB.deptGroups.map(x => ({ ...x, depts: [...x.depts] }));
  DB.deptGroups = DB.deptGroups.filter(x => x.id !== id);
  const saved = await syncStorage('deptGroups', { baseline: prevGroups });
  if (!saved) { DB.deptGroups = prevGroups; renderDeptGroupList(); return; }
  logSystemAction('USER_MGM', 'DELETE_DEPT_GROUP', `Xóa Khối/Ban [${g.name}]`, 'SUCCESS', g.name);
  renderDeptGroupList();
  populateDropdowns();
  refreshPermDeptGroupFilterAfterKhoiBanChange();
}

// Đổi danh sách Phòng Ban con của 1 Khối/Ban — đọc giá trị hiện có trong widget renderMultiSelectDropdown()
// bằng getMultiSelectValues() khi bấm nút "💾 Lưu Phòng Ban" (KHÔNG dùng callback onChange live-save vì
// renderMultiSelectDropdown() tự bắn onChange ngay cả lúc SETUP với initialSelected — live-save sẽ gọi
// ngược lại renderDeptGroupList() ngay trong lúc đang dựng DOM, cùng lý do khiến khối
// renderOperationOrderReceiptScopeCheckboxes() cũng chỉ đọc giá trị lúc submit form, không live-save).
async function saveDeptGroupChildren(id) {
  const g = DB.deptGroups.find(x => x.id === id);
  if (!g) return;
  const prevDepts = [...g.depts];
  const prevGroups = DB.deptGroups.map(x => ({ ...x, depts: [...x.depts] }));
  g.depts = getMultiSelectValues(`deptGroupChildren_${id}`);
  const saved = await syncStorage('deptGroups', { baseline: prevGroups });
  if (!saved) { g.depts = prevDepts; return; }
  logSystemAction('USER_MGM', 'UPDATE_DEPT_GROUP_CHILDREN', `Cập nhật Phòng Ban con của Khối/Ban [${g.name}]: ${g.depts.join(', ') || '(rỗng)'}`, 'SUCCESS', g.name);
  populateDropdowns();
  refreshPermDeptGroupFilterAfterKhoiBanChange();
  alert(`✅ Đã lưu ${g.depts.length} Phòng Ban thuộc Khối/Ban "${g.name}".`);
}

function renderDeptGroupList() {
  const wrap = document.getElementById('deptGroupListWrap');
  if (!wrap) return;
  wrap.innerHTML = renderObjectCatalogBulkBarHtml('deptGroups', 'div') + ((DB.deptGroups || []).map(g => `
    <div class="bg-white rounded border p-2.5 space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="font-semibold text-xs flex items-center gap-2">${renderObjectCatalogBulkCheckboxHtml('deptGroups', g.id)}${escapeHtml(g.name)} <span class="text-gray-400 font-normal">(${g.depts.length} phòng ban)</span></span>
        <div class="flex gap-2 shrink-0">
          <button type="button" data-op="renameDeptGroup" data-arg0="${g.id}" class="text-blue-600 font-bold hover:underline text-xs whitespace-nowrap">✏️ Sửa tên</button>
          <button type="button" data-op="deleteDeptGroup" data-arg0="${g.id}" class="text-red-500 font-bold hover:underline text-xs">Xóa</button>
        </div>
      </div>
      <div id="deptGroupChildren_${g.id}"></div>
      <div class="flex justify-end">
        <button type="button" data-op="saveDeptGroupChildren" data-arg0="${g.id}" class="bg-purple-600 text-white text-[11px] font-bold px-2.5 py-1 rounded hover:bg-purple-700">💾 Lưu Phòng Ban</button>
      </div>
    </div>
  `).join('') || '<p class="text-[11px] text-gray-400 italic">Chưa có Khối/Ban nào.</p>');
  (DB.deptGroups || []).forEach(g => {
    renderMultiSelectDropdown(`deptGroupChildren_${g.id}`, DB.depts, g.depts, {
      placeholder: '🔍 Tìm Phòng Ban để gán vào Khối này...',
      emptyText: 'Chưa gán Phòng Ban nào.'
    });
  });
}

// ===== laborContractTypes ("Loại HĐLĐ", 11/2026 — xem defaults.js) — mảng OBJECT {id,label,
// isSystemDefault,order} dùng CHUNG cho "Loại HĐLĐ Dự Kiến" (hrpOnbPlannedContractType, Onboarding) +
// "Loại Hợp Đồng" thật (hrcNewContractType, Hợp Đồng Lao Động). 3 mã HỆ THỐNG (PROBATION/FIXED_TERM/
// INDEFINITE, isSystemDefault:true) khoá XOÁ (🔒, mirror isSystemDefault ở
// module-admin-submissiongroups.js) — CHỈ đổi được label, id giữ cố định vì lib/laborContract.js dùng
// CHÍNH các mã này (literal) để tính tiến trình thử việc + áp giới hạn pháp luật. Loại TUỲ BIẾN admin
// tự thêm: Thêm/Sửa tên/Xoá tự do, KHÔNG áp giới hạn gia hạn nào (theo yêu cầu người dùng — "không cần,
// để tự do"); server (assertLaborContractTypesSafeToSave(), lib/createValidation.js) vẫn chặn xoá nếu
// đang được hrProcesses/laborContracts tham chiếu. =====
async function saveLaborContractType(e) {
  e.preventDefault();
  const label = document.getElementById('txtLaborContractTypeName').value.trim();
  if (!label) return;
  const list = DB.laborContractTypes || (DB.laborContractTypes = []);
  if (list.some(t => t.label === label)) return alert('Loại HĐLĐ này đã có trong danh mục!');
  const prevList = list.map(t => ({ ...t }));
  const newId = 'CUSTOM_' + Date.now().toString(36).toUpperCase();
  const order = Math.max(-1, ...list.map(t => t.order ?? 0)) + 1;
  DB.laborContractTypes = [...list, { id: newId, label, isSystemDefault: false, order }];
  const saved = await syncStorage('laborContractTypes', { baseline: prevList });
  if (!saved) { DB.laborContractTypes = prevList; return; }
  logSystemAction('CONFIG', 'ADD_LABOR_CONTRACT_TYPE', `Thêm loại HĐLĐ mới [${label}]`, 'SUCCESS', newId);
  document.getElementById('txtLaborContractTypeName').value = '';
  renderLaborContractTypeList();
}

async function renameLaborContractType(id) {
  const t = (DB.laborContractTypes || []).find(x => x.id === id);
  if (!t) return;
  const newLabel = String(prompt('Tên hiển thị mới:', t.label) || '').trim();
  if (!newLabel || newLabel === t.label) return;
  if ((DB.laborContractTypes || []).some(x => x.id !== id && x.label === newLabel)) return alert('Tên này đã có trong danh mục!');
  const prevLabel = t.label;
  const prevList = DB.laborContractTypes.map(x => ({ ...x }));
  t.label = newLabel;
  const saved = await syncStorage('laborContractTypes', { baseline: prevList });
  if (!saved) { t.label = prevLabel; renderLaborContractTypeList(); return; }
  logSystemAction('CONFIG', 'RENAME_LABOR_CONTRACT_TYPE', `Đổi tên loại HĐLĐ [${id}] -> [${newLabel}]`, 'SUCCESS', id);
  renderLaborContractTypeList();
}

async function deleteLaborContractType(id) {
  const t = (DB.laborContractTypes || []).find(x => x.id === id);
  if (!t) return;
  if (t.isSystemDefault) return alert('Đây là loại mặc định hệ thống — không xoá được (chỉ đổi tên hiển thị).');
  if (!confirm(`Xoá loại HĐLĐ "${t.label}"? Chỉ xoá được nếu KHÔNG còn hồ sơ nào đang dùng loại này (server sẽ tự kiểm tra lại).`)) return;
  const prevList = (DB.laborContractTypes || []).map(x => ({ ...x }));
  DB.laborContractTypes = (DB.laborContractTypes || []).filter(x => x.id !== id);
  const saved = await syncStorage('laborContractTypes', { baseline: prevList });
  if (!saved) { DB.laborContractTypes = prevList; renderLaborContractTypeList(); return; }
  logSystemAction('CONFIG', 'DELETE_LABOR_CONTRACT_TYPE', `Xoá loại HĐLĐ [${t.label}]`, 'SUCCESS', id);
  renderLaborContractTypeList();
}

function renderLaborContractTypeList() {
  const wrap = document.getElementById('laborContractTypeListWrap');
  if (!wrap) return;
  const list = [...(DB.laborContractTypes || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  wrap.innerHTML = list.map(t => `
    <div class="bg-white rounded border p-2 flex items-center justify-between gap-2">
      <span class="font-semibold text-xs">${escapeHtml(t.label)}${t.isSystemDefault ? ' <span class="text-[10px] text-fuchsia-600">🔒 Mặc định hệ thống</span>' : ''}</span>
      <div class="space-x-2 whitespace-nowrap">
        <button type="button" data-op="renameLaborContractType" data-arg0="${escapeHtml(t.id)}" class="text-blue-600 hover:text-blue-800 text-xs font-bold">✏️ Sửa tên</button>
        ${t.isSystemDefault ? '' : `<button type="button" data-op="deleteLaborContractType" data-arg0="${escapeHtml(t.id)}" class="text-red-600 hover:text-red-800 text-xs font-bold">🗑️ Xoá</button>`}
      </div>
    </div>
  `).join('') || '<p class="text-[11px] text-gray-400 italic">Chưa có loại HĐLĐ nào.</p>';
}

// ===== Danh Mục Siêu Thị (DB.stores) — TÁCH RIÊNG khỏi DB.depts (xem defaults.js), cùng khuôn CRUD
// đơn giản với Phòng Ban ở trên (không kiểm tra usage trước khi xóa) — dùng cho Vị Trí "Siêu Thị" ở
// form Người Dùng và module Đồng Phục (xem renderUniformAllocationBlocks()). =====
// Lõi thêm 1 siêu thị vào Danh Mục — TÁCH RIÊNG khỏi saveStore() (đọc thẳng ô #txtStoreName của màn
// Quản Lý Danh Mục) để dùng chung được cho nút "+ Thêm siêu thị mới" ngay tại form Người Dùng (Vị Trí
// "Siêu Thị", xem promptAddStoreInline() — theo yêu cầu người dùng 10/2026: đang tạo/sửa 1 người Siêu
// Thị mà siêu thị họ thuộc về CHƯA có trong Danh Mục thì không phải rời form đi thêm trước). Trả về
// true/false (đã tự alert lý do khi false) để caller biết có nên tiếp tục chọn giá trị đó hay không.
// LỖI ĐÃ VÁ (báo cáo thực tế "danh mục siêu thị không lưu được khi chọn siêu thị, cửa hàng"): trước đây
// KHÔNG await syncStorage('stores') và KHÔNG rollback DB.stores khi lưu thất bại (409 xung đột/mất mạng)
// — DB.stores/renderStoreList() vẫn hiện siêu thị vừa thêm/xoá như đã lưu xong (dù syncStorage() có tự
// alert lỗi ở nền), khiến F5 sau đó mới lộ ra là chưa hề lưu được lên server. Nay await + rollback đúng
// khuôn setStoreType() (đã làm đúng từ đầu) áp dụng cho cả add/xoá bên dưới.
async function addStoreToCatalog(name) {
  if (!name) return false;
  name = spellName(name); if (catalogNameTaken(name, DB.stores, 'Siêu thị')) return false;
  const prevStores = [...DB.stores];
  DB.stores.push(name);
  const saved = await syncStorage('stores', { baseline: prevStores });
  if (!saved) { DB.stores = prevStores; return false; }
  logSystemAction('USER_MGM', 'ADD_STORE', `Thêm siêu thị mới [${name}]`, 'SUCCESS', name);
  return true;
}

async function saveStore(e) {
  e.preventDefault();
  const name = document.getElementById('txtStoreName').value.trim();
  if (!name) return;
  if (!(await addStoreToCatalog(name))) return;
  document.getElementById('txtStoreName').value = '';
  renderStoreList();
  populateDropdowns();
}

// "+ Thêm siêu thị mới" ngay tại ô "Siêu Thị" của form Người Dùng — gõ tên mới, tự thêm vào Danh Mục
// Siêu Thị (addStoreToCatalog() ở trên) + populateDropdowns() nạp lại toàn bộ dropdown (kể cả #uStore)
// + tự CHỌN LUÔN giá trị vừa thêm, không phải rời form đi Quản Lý Danh Mục thêm trước rồi quay lại.
async function promptAddStoreInline() {
  const name = String(prompt('Tên siêu thị mới:') || '').trim();
  if (!name) return;
  if (!(await addStoreToCatalog(name))) return;
  populateDropdowns();
  document.getElementById('uStore').value = name;
}

async function deleteStore(name) {
  if (!confirmCatalogValueDeletion('siêu thị', name)) return;
  const prevStores = [...DB.stores];
  // LỖI ĐÃ VÁ (re-audit lần 4, mức Thấp): deleteDept()/deleteJobTitle() ở trên đã dọn
  // workflowParticipatingDeptGroups[].depts[] + workflowParticipatingPositions[] từ đợt re-audit lần 3,
  // nhưng deleteStore()/deleteStoreJobTitle() (ngay dưới) bị bỏ sót — BẤT ĐỐI XỨNG, dù 1 tên siêu thị
  // hoàn toàn có thể xuất hiện ở CẢ 2 danh mục này (cascadeStoreRename() ở lib/catalogRename.js đã
  // cascade ĐỔI TÊN cho cả 2, xem cascadeWorkflowParticipatingDepts()/cascadeWorkflowParticipatingPositionPairs() —
  // XOÁ thì phải dọn tương tự, không chỉ đổi tên). Để lại "ma" (tên siêu thị đã xoá) trong 2 danh mục
  // cấu hình đó — không gây lỗi crash, chỉ là tên đã xoá vẫn hiện trên UI cấu hình, gây nhầm lẫn cho
  // admin. Cùng khuôn deleteDept() ở trên.
  const prevWfDeptGroups = (DB.workflowParticipatingDeptGroups || []).map(g => ({ ...g, depts: [...(g.depts || [])] }));
  const prevWfPositions = (DB.workflowParticipatingPositions || []).map(p => ({ ...p }));
  DB.stores = DB.stores.filter(s => s !== name);
  const affectedWfGroups = (DB.workflowParticipatingDeptGroups || []).filter(g => (g.depts || []).includes(name));
  if (affectedWfGroups.length) affectedWfGroups.forEach(g => { g.depts = g.depts.filter(d => d !== name); });
  const wfPositionsChanged = (DB.workflowParticipatingPositions || []).some(p => p.dept === name);
  if (wfPositionsChanged) DB.workflowParticipatingPositions = (DB.workflowParticipatingPositions || []).filter(p => p.dept !== name);
  const [saved, savedWfGroups, savedWfPositions] = await Promise.all([
    syncStorage('stores', { baseline: prevStores }),
    affectedWfGroups.length ? syncStorage('workflowParticipatingDeptGroups', { baseline: prevWfDeptGroups }) : Promise.resolve(true),
    wfPositionsChanged ? syncStorage('workflowParticipatingPositions', { baseline: prevWfPositions, arrayKeyFn: encodeWfPositionPair }) : Promise.resolve(true)
  ]);
  if (!saved || !savedWfGroups || !savedWfPositions) {
    DB.stores = prevStores; DB.workflowParticipatingDeptGroups = prevWfDeptGroups; DB.workflowParticipatingPositions = prevWfPositions;
    renderStoreList();
    return;
  }
  logSystemAction('USER_MGM', 'DELETE_STORE', `Xóa siêu thị [${name}]`, 'SUCCESS', name);
  renderStoreList();
  populateDropdowns();
}

// ===== Địa Điểm HO (v32.94): { tên: mã chấm công }. Tên đã có thì lưu là đổi mã. Trùng mã siêu thị: máy chủ từ chối. =====
function renderHoLocationList() {
  const ul = document.getElementById('hoLocationList');
  if (!ul) return;
  const entries = Object.entries(DB.hoLocationCodes || {}).sort((a, b) => a[1].localeCompare(b[1]));
  ul.innerHTML = entries.map(([name, code]) => `
    <li class="p-2 flex items-center gap-2">
      <span class="flex-1">${escapeHtml(name)}</span><b class="font-mono">${escapeHtml(code)}</b>
      <button type="button" data-op="editHoLocation" data-arg0="'${escapeHtml(name)}'" class="text-blue-600 font-bold hover:underline">✏️ Sửa</button>
      <button type="button" data-op="deleteHoLocation" data-arg0="'${escapeHtml(name)}'" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>`).join('') || '<li class="p-2 text-gray-500">Chưa khai địa điểm HO nào.</li>';
}
async function storeHoLocations(next, description) {
  const prev = { ...(DB.hoLocationCodes || {}) };
  DB.hoLocationCodes = next;
  const saved = await syncStorage('hoLocationCodes', { baseline: prev });
  if (!saved) DB.hoLocationCodes = prev;
  else logSystemAction('USER_MGM', 'SET_HO_LOCATION', description, 'SUCCESS', 'hoLocationCodes');
  renderHoLocationList();
  return saved;
}
async function saveHoLocation(e) {
  e.preventDefault();
  const nameEl = document.getElementById('txtHoLocationName'), codeEl = document.getElementById('txtHoLocationCode');
  const name = nameEl.value.trim(), code = codeEl.value.trim();
  if (!name || !code) return;
  const owner = Object.entries(DB.storeExternalCodes || {}).find(([, raw]) => String(raw).split(',').some(c => c.trim().toUpperCase() === code.toUpperCase()))
    || Object.entries(DB.hoLocationCodes || {}).find(([n, c]) => n !== name && c.toUpperCase() === code.toUpperCase());
  if (owner) return alert(`⛔ Mã "${code}" đã dùng cho "${owner[0]}".`);
  if (await storeHoLocations({ ...(DB.hoLocationCodes || {}), [name]: code }, `Địa điểm HO [${name}] → mã [${code}]`)) { nameEl.value = ''; codeEl.value = ''; }
}
function editHoLocation(name) {
  document.getElementById('txtHoLocationName').value = name;
  document.getElementById('txtHoLocationCode').value = (DB.hoLocationCodes || {})[name] || '';
  document.getElementById('txtHoLocationCode').focus();
}
async function deleteHoLocation(name) {
  if (!confirm(`Xóa địa điểm HO "${name}"? Lượt chấm công ở mã này sẽ báo "Mã Điểm chưa khai báo".`)) return;
  const next = { ...(DB.hoLocationCodes || {}) };
  delete next[name];
  await storeHoLocations(next, `Xóa địa điểm HO [${name}]`);
}

function renderStoreList() {
  renderHoLocationList();
  const ul = document.getElementById('storeList');
  if (!ul) return;
  const types = DB.storeTypes || {};
  const externalCodes = DB.storeExternalCodes || {};
  ul.innerHTML = renderCatalogBulkBarHtml('stores') + DB.stores.map(s => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderCatalogBulkCheckboxHtml('stores', s)}
      <span class="flex-1">${escapeHtml(s)}</span>
      <select data-op-change="setStoreType" data-arg0="'${escapeHtml(s)}'" data-arg-value="1" class="border rounded text-[11px] p-0.5">
        <option value="" ${!types[s] ? 'selected' : ''}>— Chưa phân loại —</option>
        <option value="ST" ${types[s] === 'ST' ? 'selected' : ''}>Siêu Thị</option>
        <option value="CH" ${types[s] === 'CH' ? 'selected' : ''}>Cửa Hàng</option>
        <option value="WH" ${types[s] === 'WH' ? 'selected' : ''}>Kho</option>
      </select>
      <input type="text" value="${escapeHtml(externalCodes[s] || '')}" placeholder="Mã Điểm (nhiều mã: 217,305)"
        class="border rounded text-[11px] p-0.5 w-28" title="Mã Điểm (API Tồn Kho đối tác) — dùng cho Đối Chiếu Kệ &amp; Tồn Kho ở Kiểm Soát Hàng Hóa. Sáp nhập 2 siêu thị cũ về chung 1 Mã Điểm thì gõ nhiều mã cách nhau dấu phẩy (VD &quot;217,305&quot;) — hệ thống tự gộp tồn kho của cả 2 mã. Gõ xong bấm nút 💾 Lưu bên cạnh (KHÔNG tự lưu khi rời ô, theo đúng yêu cầu người dùng — xem saveStoreExternalCodeFromInput()).">
      <button type="button" data-op="saveStoreExternalCodeFromInput" data-arg-el="0" data-arg1="'${escapeHtml(s)}'" class="text-[10px] bg-emerald-600 text-white px-1.5 py-0.5 rounded font-bold hover:bg-emerald-700 whitespace-nowrap" title="Lưu Mã Điểm cho đúng dòng này">💾 Lưu</button>
      <button data-op="renameStore" data-arg0="'${escapeHtml(s)}'" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
      <button data-op="deleteStore" data-arg0="'${escapeHtml(s)}'" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('');
}

// setStoreType() — gán phân loại Siêu Thị (ST)/Cửa Hàng (CH) cho 1 tên trong Danh Mục Siêu Thị (10/2026,
// yêu cầu người dùng — phục vụ Dashboard "Báo Cáo Đánh Giá VSATTP" tách riêng Top 5/tỷ lệ vi phạm theo
// ST/CH, xem renderChecklistVsattpDashboard() ở module-checklist.js). DB.stores TỰ NÓ không đổi hình
// dạng — storeTypes là 1 catalog map RIÊNG { [tên]: 'ST'|'CH' }, xem chú thích đầy đủ ở defaults.js.
async function setStoreType(name, type) {
  const prev = { ...(DB.storeTypes || {}) };
  const next = { ...(DB.storeTypes || {}) };
  if (type) next[name] = type; else delete next[name];
  DB.storeTypes = next;
  const saved = await syncStorage('storeTypes', { baseline: prev });
  if (!saved) { DB.storeTypes = prev; renderStoreList(); return; }
  logSystemAction('USER_MGM', 'SET_STORE_TYPE', `Phân loại siêu thị [${name}] → [${type || 'Chưa phân loại'}]`, 'SUCCESS', name);
}

// saveStoreExternalCodeFromInput() — nút "💾 Lưu" riêng từng dòng (11/2026, theo yêu cầu TRỰC TIẾP của
// người dùng sau khi báo "nhập mã điểm xong refresh lại mất hết dữ liệu" — trước đây field này tự lưu
// NGAY khi rời ô (data-op-change="setStoreExternalCode" trên chính input, không có nút riêng), người
// dùng không có cách nào BIẾT CHẮC lượt lưu đã thành công thật sự trước khi rời màn hình/tải lại trang.
// Đổi hẳn sang nút Lưu tường minh — bấm xong mới gửi lên server, và setStoreExternalCode() bên dưới giờ
// ĐỌC LẠI NGAY từ server sau khi lưu (round-trip thật, không chỉ tin optimistic update ở DB phía trình
// duyệt) để xác nhận đúng giá trị đã thực sự nằm trong CSDL trước khi báo "Đã lưu" — nếu đọc lại KHÔNG
// khớp giá trị vừa gửi (dấu hiệu lưu "thành công giả" — HTTP 200 nhưng dữ liệu không thực sự persist,
// nghi vấn người dùng từng nêu ở inventoryApiConfig trước đó), báo lỗi RÕ RÀNG thay vì im lặng coi là
// xong như luồng auto-save cũ.
// LỖI ĐÃ VÁ (11/2026, người dùng báo "lưu mã xong ấn OK thì mất luôn mã" kèm ảnh chụp alert xác nhận
// "(đã xoá)" ngay lúc lưu): `data-arg-el="0"` (xem cspReadArgSlot() ở core.js) luôn trả về CHÍNH phần tử
// đang mang `data-op` — tức là cái NÚT 💾 Lưu vừa bấm, KHÔNG PHẢI ô input kề bên như code cũ lầm tưởng
// (quy ước data-arg-el chỉ đúng khi gắn trực tiếp LÊN input/checkbox đang đổi giá trị — VD data-op-change
// trên chính checkbox — chứ không phải 1 nút RIÊNG đứng cạnh input). `btnEl.value` (nút <button> không
// có thuộc tính value) luôn đọc ra chuỗi rỗng "" -> setStoreExternalCode() nhận "" -> XOÁ mã vừa nhập ngay
// trong chính lượt lưu đó, dù người dùng rõ ràng đã gõ mã. Vá bằng cách tự đọc đúng input kề trước nút
// (`btnEl.previousElementSibling`, đúng thứ tự dựng HTML ở renderStoreList() trên — input luôn đứng ngay
// trước nút Lưu) thay vì tin `data-arg-el="0"` trỏ nhầm.
async function saveStoreExternalCodeFromInput(btnEl, name) {
  const inputEl = btnEl && btnEl.previousElementSibling;
  if (!inputEl) return;
  await setStoreExternalCode(name, inputEl.value);
}

// setStoreExternalCode() — gán "Mã Điểm" (API Tồn Kho đối tác BRGMART, tài liệu v1.1 10/2026) cho 1 tên
// trong Danh Mục Siêu Thị, dùng cho Đối Chiếu Kệ & Tồn Kho (Kiểm Soát Hàng Hóa) — server tự tra map này
// theo dept người đăng nhập (routes/shelfStock.js), KHÔNG BAO GIỜ nhận mã này từ client. Admin tự nhập
// tay (không tự động đoán/khớp) — cùng khuôn setStoreType() ở trên, storeExternalCodes là 1 catalog map
// RIÊNG { [tên]: '<maDiem>' }. Gọi từ saveStoreExternalCodeFromInput() (nút Lưu tường minh, xem chú
// thích đầy đủ ở đó) — KHÔNG còn gắn thẳng vào data-op-change của input nữa.
//
// HỖ TRỢ NHIỀU MÃ ĐIỂM cách nhau dấu phẩy (11/2026, theo yêu cầu người dùng — sáp nhập 2 siêu thị cũ về
// chung 1 Mã Điểm tra cứu, xem getSystemInventoryForMaDiem() ở jobs/inventorySync.js — phía đọc tự tách
// + gộp tồn kho của từng mã). Tự dọn khoảng trắng dư + mã rỗng/trùng NGAY ở đây (VD "217,  305 , 217" ->
// "217,305") để giá trị lưu trong CSDL luôn gọn, không phụ thuộc client gõ sạch hay không.
async function setStoreExternalCode(name, maDiem) {
  const prev = { ...(DB.storeExternalCodes || {}) };
  const next = { ...(DB.storeExternalCodes || {}) };
  const trimmed = [...new Set(String(maDiem || '').split(',').map(s => s.trim()).filter(Boolean))].join(',');
  if (trimmed) next[name] = trimmed; else delete next[name];
  DB.storeExternalCodes = next;
  const saved = await syncStorage('storeExternalCodes', { baseline: prev });
  if (!saved) { DB.storeExternalCodes = prev; renderStoreList(); return; }

  // Xác nhận THẬT bằng cách đọc lại trực tiếp từ server (bỏ qua mọi cache DB phía trình duyệt) — syncStorage()
  // trả `true` chỉ có nghĩa "server trả HTTP 200", KHÔNG tự nó chứng minh dữ liệu đã thực sự nằm trong CSDL
  // (xem chú thích saveStoreExternalCodeFromInput() ở trên). GET /api/data/storeExternalCodes luôn đọc
  // thẳng CSDL (routes/data.js, không có tầng cache riêng cho key này).
  let verified = false;
  try {
    const res = await fetch('/api/data/storeExternalCodes');
    if (res.ok) {
      const fresh = await res.json().catch(() => null);
      verified = !!fresh && fresh[name] === (trimmed || undefined);
      if (res.ok) DB.storeExternalCodes = fresh || {};
    }
  } catch (e) {
    console.error('Không đọc lại được storeExternalCodes để xác nhận:', e);
  }
  renderStoreList();
  if (!verified) {
    alert(`⛔ CẢNH BÁO: Server báo đã lưu Mã Điểm [${name}] nhưng đọc lại KHÔNG khớp giá trị vừa nhập — dữ liệu có thể KHÔNG được lưu thật trên máy chủ. Vui lòng thử lại, và báo ngay cho IT/Claude nếu lặp lại (kèm ảnh chụp F12 > Network > request "storeExternalCodes" nếu có thể).`);
    return;
  }
  logSystemAction('USER_MGM', 'SET_STORE_EXTERNAL_CODE', `Cấu hình Mã Điểm API Tồn Kho [${name}] → [${trimmed || '(xoá)'}]`, 'SUCCESS', name);
  alert(`✅ Đã lưu Mã Điểm cho [${name}]${trimmed ? `: ${trimmed}` : ' (đã xoá)'} — đã xác nhận lại từ máy chủ.`);
}

// Sửa (rename, CÓ CASCADE) 1 giá trị trong danh mục "stores"/"jobTitles"/"storeJobTitles" — gọi route
// server riêng POST /api/admin/renameCatalogEntry (routes/adminCatalog.js), KHÔNG dùng syncStorage()
// thường: route đó tự ghi danh mục + cascade cập nhật MỌI nơi khác đang lưu nguyên chuỗi cũ (xem
// lib/catalogRename.js — user.dept/jobTitle, docs/submissions/carRegs/officeReqs/vppRegistrations/
// itPriceApprovals/budgetEntries/uniformIssuances/uniformStockAdjustments/uniformTransfers.dept,
// contracts.dept+custodianDept, uniformPeriods[].allocations[].dept, vppExcludedJobTitles[]...).
// DB.<catalogKey> phía trình duyệt được cập nhật NGAY từ giá trị server trả về, nhưng các collection
// KHÁC (DB.docs, DB.users, DB.contracts...) đang có sẵn trong bộ nhớ vẫn giữ TÊN CŨ cho tới khi tải lại
// trang (server đã ghi đúng tên mới) — nhắc admin tải lại trang để thấy tên mới ở TOÀN BỘ màn hình.
async function renameCatalogEntryClient(catalogKey, oldValue, catalogLabel) {
  const newValue = prompt(`Nhập tên mới cho "${oldValue}" (${catalogLabel}):`, oldValue);
  if (newValue === null) return false;
  const trimmed = newValue.trim();
  if (!trimmed || trimmed === oldValue) return false;
  try {
    const res = await fetch('/api/admin/renameCatalogEntry', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ catalogKey, oldValue, newValue: trimmed })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    DB[catalogKey] = body.catalog;
    logSystemAction('USER_MGM', 'RENAME_CATALOG_ENTRY', `Đổi tên ${catalogLabel} [${oldValue}] → [${trimmed}]`, 'SUCCESS', trimmed);
    alert(`✅ Đã đổi tên "${oldValue}" thành "${trimmed}" ${body.warnings?.length ? '(CÒN PHẦN CHƯA ĐỔI, xem bên dưới)' : '(đã cập nhật mọi hồ sơ/tài khoản liên quan ở máy chủ)'}.\n\nVui lòng TẢI LẠI TRANG để thấy tên mới hiển thị ở toàn bộ màn hình (các hồ sơ đang mở sẵn trong phiên này vẫn tạm hiện tên cũ cho tới khi tải lại).${body.warnings?.length ? `\n\n⚠️ CẦN XỬ LÝ THÊM:\n${body.warnings.join('\n')}` : ''}`);
    return true;
  } catch (err) {
    alert(`⛔ Lỗi đổi tên: ${err.message}`);
    return false;
  }
}

async function renameStore(name) {
  const ok = await renameCatalogEntryClient('stores', name, 'Danh Mục Siêu Thị');
  if (ok) { renderStoreList(); populateDropdowns(); }
}

// ---------- Import Excel Danh Mục Siêu Thị (mục 3b) — copy khuôn 2 bước của training-roster
// (onTrainingRosterFileChange()/addTrainingRosterFileFound()): đọc + xem trước (mới/trùng) NGAY khi
// chọn file (server đối chiếu với DB.stores hiện có, xem routes/storeCatalogImport.js), client tự merge
// phần "mới" vào DB.stores rồi gọi syncStorage('stores') có sẵn khi bấm Xác Nhận — KHÔNG có route
// "confirm add" riêng vì stores là mảng phẳng đơn giản. ----------
let storeImportPreviewItems = []; // kết quả gần nhất từ /api/stores/parse-import

const STORE_TYPE_LABEL_VI_CLIENT = { ST: 'Siêu Thị', CH: 'Cửa Hàng', WH: 'Kho' };

// 📤 Xuất Excel Danh Mục Siêu Thị (10/2026, theo yêu cầu người dùng — trước đây panel này CHỈ có "⬇️ Tải
// Mẫu"/"📥 Nhập Excel", chưa từng xuất được danh sách hiện có) — 3 cột Tên + Loại + Mã Điểm (cột Mã Điểm
// thêm 11/2026, cùng đợt đồng bộ mẫu Tải/Nhập ở dưới — khớp đúng cột "Mã Điểm API Tồn Kho" ở renderStoreList()),
// dùng chung route generic POST /api/admin/export-xlsx (không cần route riêng, xem downloadXlsxFromServer() ở core.js).
async function exportStoreCatalogExcel() {
  const types = DB.storeTypes || {};
  const externalCodes = DB.storeExternalCodes || {};
  const rows = (DB.stores || []).map(s => ({ name: s, type: STORE_TYPE_LABEL_VI_CLIENT[types[s]] || '', externalCode: externalCodes[s] || '' }));
  await downloadXlsxFromServer('DanhSachSieuThi.xlsx', 'Danh Sách Siêu Thị', [
    { key: 'name', header: 'Tên Siêu Thị' },
    { key: 'type', header: 'Loại' },
    { key: 'externalCode', header: 'Mã Điểm API Tồn Kho' }
  ], rows);
}

async function onStoreImportFileChange(event) {
  const file = event.target.files[0];
  storeImportPreviewItems = [];
  document.getElementById('storeImportPreviewWrap').classList.add('hidden');
  document.getElementById('storeImportConfirmBtn').classList.add('hidden');
  const statusEl = document.getElementById('storeImportStatus');
  if (!file) { statusEl.innerText = ''; return; }

  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/stores/parse-import', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    storeImportPreviewItems = data.items;
    const types = DB.storeTypes || {};
    const externalCodes = DB.storeExternalCodes || {};
    const newCount = data.items.filter(it => it.isNew).length;
    // typeChangeCount — dòng có cột "Loại" điền khác giá trị đang lưu (kể cả siêu thị ĐÃ CÓ sẵn, theo
    // yêu cầu người dùng "để có thể import luôn mục này" — không chỉ áp dụng cho siêu thị MỚI).
    const typeChangeCount = data.items.filter(it => it.type && types[it.name] !== it.type).length;
    // externalCodeChangeCount (11/2026, theo yêu cầu người dùng "mẫu tải/nhập/xuất phải có thêm trường
    // mã điểm") — cùng khuôn typeChangeCount ở trên, áp dụng cho cả siêu thị ĐÃ CÓ sẵn.
    const externalCodeChangeCount = data.items.filter(it => it.externalCode && externalCodes[it.name] !== it.externalCode).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${newCount}/${data.items.length} siêu thị MỚI` +
      (typeChangeCount ? `, ${typeChangeCount} dòng sẽ cập nhật "Loại"` : '') +
      (externalCodeChangeCount ? `, ${externalCodeChangeCount} dòng sẽ cập nhật "Mã Điểm"` : '') + '.';
    document.getElementById('storeImportPreviewBody').innerHTML = data.items.map(it => `<tr>
      <td class="p-1">${escapeHtml(it.name)}</td>
      <td class="p-1">${it.type ? escapeHtml(STORE_TYPE_LABEL_VI_CLIENT[it.type] || it.type) : '<span class="text-gray-400">—</span>'}</td>
      <td class="p-1">${it.externalCode ? escapeHtml(it.externalCode) : '<span class="text-gray-400">—</span>'}</td>
      <td class="p-1">${it.isNew ? '<span class="text-emerald-600">✅ Mới</span>' : '<span class="text-gray-400">— Đã có</span>'}</td>
    </tr>`).join('');
    document.getElementById('storeImportPreviewWrap').classList.remove('hidden');
    if (newCount > 0 || typeChangeCount > 0 || externalCodeChangeCount > 0) document.getElementById('storeImportConfirmBtn').classList.remove('hidden');
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}

async function confirmStoreImport() {
  const newNames = storeImportPreviewItems.filter(it => it.isNew).map(it => it.name);
  const typeChanges = storeImportPreviewItems.filter(it => it.type && (DB.storeTypes || {})[it.name] !== it.type);
  // externalCodeChanges (11/2026) — cùng khuôn typeChanges ở trên, áp dụng cho DB.storeExternalCodes.
  const externalCodeChanges = storeImportPreviewItems.filter(it => it.externalCode && (DB.storeExternalCodes || {})[it.name] !== it.externalCode);
  if (!newNames.length && !typeChanges.length && !externalCodeChanges.length) return;
  const prevStores = [...DB.stores];
  const prevTypes = { ...(DB.storeTypes || {}) };
  const prevExternalCodes = { ...(DB.storeExternalCodes || {}) };
  if (newNames.length) DB.stores = [...DB.stores, ...newNames];
  if (typeChanges.length) {
    const nextTypes = { ...(DB.storeTypes || {}) };
    typeChanges.forEach(it => { nextTypes[it.name] = it.type; });
    DB.storeTypes = nextTypes;
  }
  if (externalCodeChanges.length) {
    const nextExternalCodes = { ...(DB.storeExternalCodes || {}) };
    externalCodeChanges.forEach(it => { nextExternalCodes[it.name] = it.externalCode; });
    DB.storeExternalCodes = nextExternalCodes;
  }
  const baselineByKey = { stores: prevStores, storeTypes: prevTypes, storeExternalCodes: prevExternalCodes };
  const syncKeys = [];
  if (newNames.length) syncKeys.push('stores');
  if (typeChanges.length) syncKeys.push('storeTypes');
  if (externalCodeChanges.length) syncKeys.push('storeExternalCodes');
  const results = await Promise.all(syncKeys.map(k => syncStorage(k, { baseline: baselineByKey[k] })));
  if (results.some(ok => !ok)) { DB.stores = prevStores; DB.storeTypes = prevTypes; DB.storeExternalCodes = prevExternalCodes; return; }
  logSystemAction('USER_MGM', 'IMPORT_STORES', `Import Excel: thêm ${newNames.length} siêu thị mới, cập nhật Loại cho ${typeChanges.length} dòng, cập nhật Mã Điểm cho ${externalCodeChanges.length} dòng`, 'SUCCESS', String(newNames.length));
  alert(`✅ Đã thêm ${newNames.length} siêu thị mới` + (typeChanges.length ? `, cập nhật "Loại" cho ${typeChanges.length} dòng` : '') + (externalCodeChanges.length ? `, cập nhật "Mã Điểm" cho ${externalCodeChanges.length} dòng` : '') + ' vào Danh Mục Siêu Thị.');
  storeImportPreviewItems = [];
  document.getElementById('storeImportFileInput').value = '';
  document.getElementById('storeImportStatus').innerText = '';
  document.getElementById('storeImportPreviewWrap').classList.add('hidden');
  document.getElementById('storeImportConfirmBtn').classList.add('hidden');
  renderStoreList();
  populateDropdowns();
}

// Chuyển 1 tên đang nằm trong Danh Mục Phòng Ban sang Danh Mục Siêu Thị — CHỈ đổi danh mục sở hữu cái
// tên (xóa khỏi DB.depts, thêm vào DB.stores GIỮ NGUYÊN chuỗi), KHÔNG đụng tới user.dept/item.dept của
// bất kỳ user hay bản ghi nào đã có — mọi workflow/quyền scope dùng dept làm khoá tra cứu vẫn hoạt động
// y hệt vì giá trị chuỗi không đổi, chỉ khác nơi hiển thị trong 2 danh mục quản lý.
async function moveDeptToStore(name) {
  if (DB.stores.includes(name)) return alert('Tên này đã có trong Danh Mục Siêu Thị!');
  if (!confirm(`Chuyển "${name}" từ Danh Mục Phòng Ban sang Danh Mục Siêu Thị?\n\nCác user/bản ghi đang thuộc phòng ban này sẽ KHÔNG bị ảnh hưởng — chỉ đổi nơi hiển thị trong danh mục quản lý.`)) return;
  const prevDepts = [...DB.depts], prevStores = [...DB.stores];
  DB.depts = DB.depts.filter(d => d !== name);
  DB.stores.push(name);
  // LỖI ĐÃ VÁ: 2 lượt syncStorage() độc lập trước đây không await/không rollback — nếu lượt "stores"
  // thất bại (409/mất mạng) sau khi "depts" đã lưu thành công, tên đó BIẾN MẤT khỏi cả 2 danh mục sau
  // F5 (đã xoá khỏi DB.depts thật, nhưng chưa hề thêm vào DB.stores thật). Await CẢ 2 + rollback ĐỦ CẢ
  // HAI về đúng trạng thái ban đầu nếu BẤT KỲ lượt nào thất bại, không để dở dang giữa chừng.
  const [savedDepts, savedStores] = await Promise.all([syncStorage('depts', { baseline: prevDepts }), syncStorage('stores', { baseline: prevStores })]);
  if (!savedDepts || !savedStores) {
    DB.depts = prevDepts; DB.stores = prevStores;
    renderDeptList(); renderStoreList();
    return;
  }
  logSystemAction('USER_MGM', 'MOVE_DEPT_TO_STORE', `Chuyển [${name}] từ Danh Mục Phòng Ban sang Danh Mục Siêu Thị`, 'SUCCESS', name);
  renderDeptList();
  renderStoreList();
  populateDropdowns();
}

// Danh sách Chức Danh — cùng mô hình với Phòng Ban/Phân Loại Tài Liệu ở trên (danh sách chuỗi phẳng,
// admin tự thêm/xóa). Không kiểm tra ai đang dùng chức danh sắp xóa (giống hệt xóa Phòng Ban) — chân
// ký của các hồ sơ đã tạo trước đó chỉ đơn giản không còn hiện chức danh nếu người đó bị gỡ khỏi danh
// sách sau này, không phá vỡ dữ liệu cũ.
async function saveJobTitle(e) {
  e.preventDefault();
  const name = spellName(document.getElementById('txtJobTitleName').value, DB.jobTitles, DB.storeJobTitles); // cùng một cách viết với danh mục bên siêu thị
  if (catalogNameTaken(name, DB.jobTitles, 'Chức danh')) return;
  const prevJobTitlesAdd = [...DB.jobTitles];
  DB.jobTitles.push(name);
  const saved = await syncStorage('jobTitles', { baseline: prevJobTitlesAdd });
  if (!saved) { DB.jobTitles = prevJobTitlesAdd; return; }
  logSystemAction('USER_MGM', 'ADD_JOB_TITLE', `Thêm chức danh mới [${name}]`, 'SUCCESS', name);
  document.getElementById('txtJobTitleName').value = '';
  renderJobTitleList();
  populateDropdowns();
}

async function deleteJobTitle(name) {
  if (!confirmCatalogValueDeletion('chức danh', name, 'Chức danh này có thể đang được dùng ở bước duyệt "Theo vị trí"/"Quy Trình Đặt Hàng Siêu Thị" và ở chính hồ sơ tài khoản người dùng.')) return;
  const prevJobTitles = [...DB.jobTitles];
  // LỖI ĐÃ VÁ (re-audit lần 3, mức Thấp): xoá Chức Danh trước đây không dọn workflowParticipatingPositions[]
  // (danh mục cặp {jobTitle, dept}, "Đơn Vị Tham Gia Quy Trình" > tab "Theo vị trí" — module-admin-
  // specialperm.js), để lại cặp "ma" mang chức danh đã xoá — không gây lỗi crash, chỉ là tên đã xoá vẫn
  // hiện trên UI cấu hình, gây nhầm lẫn cho admin. Cùng lớp lỗi vừa vá cho deleteDept() ở trên.
  const prevWfPositions = (DB.workflowParticipatingPositions || []).map(p => ({ ...p }));
  DB.jobTitles = DB.jobTitles.filter(t => t !== name);
  const wfPositionsChanged = (DB.workflowParticipatingPositions || []).some(p => p.jobTitle === name);
  if (wfPositionsChanged) DB.workflowParticipatingPositions = (DB.workflowParticipatingPositions || []).filter(p => p.jobTitle !== name);
  const [saved, savedWfPositions] = await Promise.all([
    syncStorage('jobTitles', { baseline: prevJobTitles }), wfPositionsChanged ? syncStorage('workflowParticipatingPositions', { baseline: prevWfPositions, arrayKeyFn: encodeWfPositionPair }) : Promise.resolve(true)
  ]);
  if (!saved || !savedWfPositions) {
    DB.jobTitles = prevJobTitles; DB.workflowParticipatingPositions = prevWfPositions;
    renderJobTitleList(); return;
  }
  logSystemAction('USER_MGM', 'DELETE_JOB_TITLE', `Xóa chức danh [${name}]`, 'SUCCESS', name);
  renderJobTitleList();
  populateDropdowns();
}

function renderJobTitleList() {
  const ul = document.getElementById('jobTitleList');
  if (!ul) return;
  ul.innerHTML = renderCatalogBulkBarHtml('jobTitles') + DB.jobTitles.map(t => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderCatalogBulkCheckboxHtml('jobTitles', t)}
      <span class="flex-1">${escapeHtml(t)}</span>
      <button data-op="renameJobTitle" data-arg0="'${escapeHtml(t)}'" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
      <button data-op="deleteJobTitle" data-arg0="'${escapeHtml(t)}'" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('');
}

async function renameJobTitle(name) {
  const ok = await renameCatalogEntryClient('jobTitles', name, 'Danh Sách Chức Danh');
  if (ok) { renderJobTitleList(); populateDropdowns(); }
}

// ===== Các danh mục chuỗi phẳng dạng GỢI Ý (10/2026, theo yêu cầu người dùng): Cấp Bậc/Lý Do Nghỉ Việc/
// Loại Kỷ Luật/Đơn Vị (Pháp Nhân)/Đối Tượng Lao Động Đặc Biệt/Tình Trạng Làm Việc Hiện Tại/Nơi Cấp CCCD
// — cùng mô hình thêm/xoá/sửa như Phòng Ban/Chức Danh ở trên, viết CHUNG 1 bộ hàm thay vì lặp lại nhiều
// lần. "✏️ Sửa" (renameGenericSimpleCatalogEntry()) dùng renameCatalogEntryClient() KHÔNG cascade (xem
// simpleArrayCatalogHandler() ở lib/catalogRename.js) — các field tham chiếu dùng sdd widget cho phép gõ
// tự do, không ép khớp đúng 1 giá trị trong danh mục, nên sửa tên ở đây không ảnh hưởng dữ liệu cũ đã lưu.
const GENERIC_SIMPLE_CATALOGS = {
  jobGrades: { listId: 'jobGradeList', inputId: 'txtJobGradeName', label: 'cấp bậc', logPrefix: 'JOB_GRADE' },
  resignationReasons: { listId: 'resignationReasonList', inputId: 'txtResignationReasonName', label: 'lý do nghỉ việc', logPrefix: 'RESIGNATION_REASON' },
  disciplinaryTypes: { listId: 'disciplinaryTypeList', inputId: 'txtDisciplinaryTypeName', label: 'loại kỷ luật', logPrefix: 'DISCIPLINARY_TYPE' },
  // 4 danh mục MỚI (10/2026, mẫu Excel 90 trường "Template_Quan_ly_ho_so_nhan_su") — cùng khuôn 3 danh
  // mục trên (chuỗi phẳng, GỢI Ý qua sdd widget), dùng cho 4 field droplist mới ở Hồ Sơ Nhân Sự.
  legalEntities: { listId: 'legalEntityList', inputId: 'txtLegalEntityName', label: 'đơn vị (pháp nhân)', logPrefix: 'LEGAL_ENTITY' },
  specialLaborStatuses: { listId: 'specialLaborStatusList', inputId: 'txtSpecialLaborStatusName', label: 'đối tượng lao động đặc biệt', logPrefix: 'SPECIAL_LABOR_STATUS' },
  currentWorkStatusDetails: { listId: 'currentWorkStatusDetailList', inputId: 'txtCurrentWorkStatusDetailName', label: 'tình trạng làm việc hiện tại', logPrefix: 'CURRENT_WORK_STATUS_DETAIL' },
  nationalIdIssuePlaces: { listId: 'nationalIdIssuePlaceList', inputId: 'txtNationalIdIssuePlaceName', label: 'nơi cấp CCCD/CMND', logPrefix: 'NATIONAL_ID_ISSUE_PLACE' },
  // educationDegrees (10/2026, báo cáo rà soát mẫu Excel mới) — cùng khuôn các danh mục trên.
  educationDegrees: { listId: 'educationDegreeList', inputId: 'txtEducationDegreeName', label: 'bằng cấp', logPrefix: 'EDUCATION_DEGREE' },
  // relationshipTypes/nationalities/contractAmendmentTypes/contractTerminationReasons (11/2026, rà soát
  // "trường có nút select nhưng đang để nhập tay" ở Onboarding/Hồ Sơ Nhân Sự/Quản Lý Hợp Đồng) — cùng
  // khuôn các danh mục trên, gom chung vào khối "Danh Mục Nhân Sự" (fuchsia) ở Quản Lý Danh Mục.
  relationshipTypes: { listId: 'relationshipTypeList', inputId: 'txtRelationshipTypeName', label: 'quan hệ', logPrefix: 'RELATIONSHIP_TYPE' },
  nationalities: { listId: 'nationalityList', inputId: 'txtNationalityName', label: 'quốc tịch', logPrefix: 'NATIONALITY' },
  contractAmendmentTypes: { listId: 'contractAmendmentTypeList', inputId: 'txtContractAmendmentTypeName', label: 'loại thay đổi hợp đồng', logPrefix: 'CONTRACT_AMENDMENT_TYPE' },
  contractTerminationReasons: { listId: 'contractTerminationReasonList', inputId: 'txtContractTerminationReasonName', label: 'lý do chấm dứt hợp đồng', logPrefix: 'CONTRACT_TERMINATION_REASON' },
  // maritalStatuses (11/2026, "đưa luôn Tình trạng hôn nhân vào danh mục") — cùng khuôn các danh mục trên.
  maritalStatuses: { listId: 'maritalStatusList', inputId: 'txtMaritalStatusName', label: 'tình trạng hôn nhân', logPrefix: 'MARITAL_STATUS' },
  // employmentTypes/workSchedules (11/2026, LỖI ĐÃ VÁ — người dùng báo "nhập xong rồi lại bị mất" vì
  // trước đây 2 danh mục này CHỈ sửa được qua Biểu Mẫu, ghi đè thẳng cả mảng, không "Sửa tên" an toàn):
  // dùng chung widget Thêm/Sửa/Xoá này như các danh mục khác, KHÁC các danh mục còn lại trong map này ở
  // chỗ "✏️ Sửa" của 2 khoá này CÓ cascade thật (xem CATALOG_HANDLERS ở lib/catalogRename.js, không phải
  // simpleArrayCatalogHandler) vì employeeProfiles/hrProcesses lưu nguyên chuỗi hiển thị.
  employmentTypes: { listId: 'employmentTypeList', inputId: 'txtEmploymentTypeName', label: 'hình thức làm việc', logPrefix: 'EMPLOYMENT_TYPE' },
  workSchedules: { listId: 'workScheduleList', inputId: 'txtWorkScheduleName', label: 'thời gian làm việc', logPrefix: 'WORK_SCHEDULE' }
};
// LỖI ĐÃ VÁ (10/2026, người dùng báo "Cấp Bậc/Lý Do Nghỉ Việc/Loại Kỷ Luật — không add được thông tin
// vào đâu"): 3 form này dùng data-op-submit="saveGenericSimpleCatalogEntry" data-arg0="'<key>'" (quy ước
// truyền tham số qua data-argN của cspCollectArgs(), xem core.js) — nhưng nhánh 'submit' của
// bindCspDelegation() KHÔNG hề gọi cspCollectArgs(), nó LUÔN gọi cứng fn(e) (chỉ truyền SubmitEvent),
// hoàn toàn bỏ qua data-arg0 (khác 3 nhánh click/change/input kia). Hậu quả: key nhận được chính là
// SubmitEvent, GENERIC_SIMPLE_CATALOGS[key] luôn undefined -> return sớm NGAY DÒNG ĐẦU, im lặng hoàn
// toàn (không alert, không fetch, không xoá input) — đúng với mô tả "không có tác dụng gì". Sửa TẠI
// ĐIỂM HẸP NHẤT (không đổi hành vi submit dùng chung cho ~70 form khác đang dựa vào đúng quy ước fn(e)
// hiện tại): nhận event thật, tự đọc key từ data-catalog-key đặt ngay trên <form> (e.target khi 'submit'
// chính là form) thay vì qua data-arg0/cspCollectArgs — xem 3 form tương ứng ở systemSection.html.
async function saveGenericSimpleCatalogEntry(e) {
  e.preventDefault();
  const key = e.target.dataset.catalogKey;
  const cfg = GENERIC_SIMPLE_CATALOGS[key];
  if (!cfg) return;
  const input = document.getElementById(cfg.inputId);
  const name = input.value.trim();
  if (!name) return;
  if ((DB[key] || []).includes(name)) return alert(`Giá trị "${name}" đã tồn tại trong danh mục ${cfg.label}!`);
  const prev = [...(DB[key] || [])];
  DB[key] = [...prev, name];
  const saved = await syncStorage(key, { baseline: prev });
  if (!saved) { DB[key] = prev; return; }
  logSystemAction('USER_MGM', `ADD_${cfg.logPrefix}`, `Thêm ${cfg.label} mới [${name}]`, 'SUCCESS', name);
  input.value = '';
  renderGenericSimpleCatalogList(key);
}
async function deleteGenericSimpleCatalogEntry(key, name) {
  const cfg = GENERIC_SIMPLE_CATALOGS[key];
  if (!cfg) return;
  if (!confirmCatalogValueDeletion(cfg.label, name)) return;
  const prev = [...(DB[key] || [])];
  DB[key] = prev.filter(v => v !== name);
  const saved = await syncStorage(key, { baseline: prev });
  if (!saved) { DB[key] = prev; renderGenericSimpleCatalogList(key); return; }
  logSystemAction('USER_MGM', `DELETE_${cfg.logPrefix}`, `Xóa ${cfg.label} [${name}]`, 'SUCCESS', name);
  renderGenericSimpleCatalogList(key);
}
function renderGenericSimpleCatalogList(key) {
  const cfg = GENERIC_SIMPLE_CATALOGS[key];
  if (!cfg) return;
  const ul = document.getElementById(cfg.listId);
  if (!ul) return;
  ul.innerHTML = renderCatalogBulkBarHtml(key) + (DB[key] || []).map((v, i, all) => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderCatalogBulkCheckboxHtml(key, v)}
      <span class="flex-1">${escapeHtml(v)}</span>
      ${key === 'jobGrades' ? [['up', '↑', 'lên (thấp hơn)', i > 0], ['down', '↓', 'xuống (cao hơn)', i < all.length - 1]].map(([dir, mark, text, on]) => `<button data-op="moveJobGrade" data-arg0="${i}" data-arg1="${dir}" title="Chuyển ${text}" aria-label="Chuyển ${escapeHtml(v)} ${text}" class="px-1.5 font-bold text-gray-600 hover:text-gray-900 ${on ? '' : 'invisible'}">${mark}</button>`).join('') : ''}
      <button data-op="renameGenericSimpleCatalogEntry" data-arg0="'${escapeHtml(key)}'" data-arg1="'${escapeHtml(v)}'" class="text-blue-600 font-bold hover:underline">✏️ Sửa</button>
      <button data-op="deleteGenericSimpleCatalogEntry" data-arg0="'${escapeHtml(key)}'" data-arg1="'${escapeHtml(v)}'" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('');
}
// renameGenericSimpleCatalogEntry (10/2026, rà soát "mọi danh mục đều phải có Sửa") — dùng CHUNG
// renameCatalogEntryClient() đã có (cùng hàm các danh mục khác đang dùng), tự đọc đúng label/key qua
// GENERIC_SIMPLE_CATALOGS — route server đã đăng ký 7 khoá này vào CATALOG_HANDLERS (không cascade, xem
// lib/catalogRename.js) + VALID_CATALOG_KEYS (routes/adminCatalog.js).
async function renameGenericSimpleCatalogEntry(key, name) {
  const cfg = GENERIC_SIMPLE_CATALOGS[key];
  if (!cfg) return;
  const ok = await renameCatalogEntryClient(key, name, cfg.label);
  if (ok) renderGenericSimpleCatalogList(key);
}
// Thứ tự Cấp Bậc từ thấp đến cao, dùng để so cấp khi tự gán kiêm nhiệm (v33.24). Không truyền baseline: danh mục vừa bị máy khác sửa thì báo để tải lại, không âm thầm bỏ thứ tự mới.
async function moveJobGrade(index, dir) {
  const i = Number(index), j = dir === 'up' ? i - 1 : i + 1, prev = [...(DB.jobGrades || [])];
  if (prev[i] == null || prev[j] == null) return;
  const next = [...prev]; [next[i], next[j]] = [next[j], next[i]]; DB.jobGrades = next;
  if (!await syncStorage('jobGrades')) DB.jobGrades = prev; else logSystemAction('USER_MGM', 'ORDER_JOB_GRADE', `Đổi thứ tự cấp bậc: ${next.join(' < ')}`, 'SUCCESS', prev[i]);
  renderJobGradeList();
}
function renderJobGradeList() { renderGenericSimpleCatalogList('jobGrades'); }
function renderResignationReasonList() { renderGenericSimpleCatalogList('resignationReasons'); }
function renderDisciplinaryTypeList() { renderGenericSimpleCatalogList('disciplinaryTypes'); }
function renderLegalEntityList() { renderGenericSimpleCatalogList('legalEntities'); }
function renderSpecialLaborStatusList() { renderGenericSimpleCatalogList('specialLaborStatuses'); }
function renderCurrentWorkStatusDetailList() { renderGenericSimpleCatalogList('currentWorkStatusDetails'); }
function renderNationalIdIssuePlaceList() { renderGenericSimpleCatalogList('nationalIdIssuePlaces'); }
function renderEducationDegreeList() { renderGenericSimpleCatalogList('educationDegrees'); }
// relationshipTypes/nationalities/contractAmendmentTypes/contractTerminationReasons (11/2026, rà soát
// "trường có nút select nhưng đang để nhập tay") — cùng khuôn các wrapper trên.
function renderRelationshipTypeList() { renderGenericSimpleCatalogList('relationshipTypes'); }
function renderNationalityList() { renderGenericSimpleCatalogList('nationalities'); }
function renderContractAmendmentTypeList() { renderGenericSimpleCatalogList('contractAmendmentTypes'); }
function renderContractTerminationReasonList() { renderGenericSimpleCatalogList('contractTerminationReasons'); }
// maritalStatuses (11/2026, "đưa luôn Tình trạng hôn nhân vào danh mục") — cùng khuôn các wrapper trên.
function renderMaritalStatusList() { renderGenericSimpleCatalogList('maritalStatuses'); }
// employmentTypes/workSchedules (11/2026, LỖI ĐÃ VÁ) — cùng khuôn các wrapper trên.
function renderEmploymentTypeList() { renderGenericSimpleCatalogList('employmentTypes'); }
function renderWorkScheduleList() { renderGenericSimpleCatalogList('workSchedules'); }

// ===== Danh Sách Chức Danh (Siêu Thị) — DB.storeJobTitles, {label}[] (mục 4a) — TÁCH khỏi DB.jobTitles
// (Khối Văn Phòng/HO), dùng cho field "Chức danh" của user posType==='STORE' ở form Người Dùng đầy đủ.
// Trước đây còn cờ restrictedFromSelfService (khoá 1 chức danh khỏi form rút gọn "Quản Lý Nhân Viên Siêu
// Thị" ở Đồng Phục) — cờ này đã bị xoá cùng sub-tab đó (gỡ hẳn, xem VERSION.md); danh mục chỉ còn 1 field
// {label}. =====
async function saveStoreJobTitle(e) {
  e.preventDefault();
  const label = spellName(document.getElementById('txtStoreJobTitleName').value, DB.storeJobTitles, DB.jobTitles);
  if (!label) return;
  if (catalogNameTaken(label, DB.storeJobTitles, 'Chức danh')) return;
  const prevStoreJobTitlesAdd = DB.storeJobTitles.map(t => ({ ...t }));
  DB.storeJobTitles.push({ label });
  const saved = await syncStorage('storeJobTitles', { baseline: prevStoreJobTitlesAdd, arrayKeyFn: (t) => t.label });
  if (!saved) { DB.storeJobTitles = prevStoreJobTitlesAdd; return; }
  logSystemAction('USER_MGM', 'ADD_STORE_JOB_TITLE', `Thêm chức danh siêu thị mới [${label}]`, 'SUCCESS', label);
  document.getElementById('txtStoreJobTitleName').value = '';
  renderStoreJobTitleList();
  populateDropdowns();
}

async function deleteStoreJobTitle(label) {
  if (!confirmCatalogValueDeletion('chức danh siêu thị', label, 'Chức danh này có thể đang được dùng ở bước duyệt "Theo vị trí"/"Quy Trình Đặt Hàng Siêu Thị" và ở chính hồ sơ tài khoản người dùng.')) return;
  const prevList = DB.storeJobTitles.map(t => ({ ...t }));
  // LỖI ĐÃ VÁ (re-audit lần 4, mức Thấp): cùng lớp lỗi vừa vá ở deleteStore() ngay trên — chức danh
  // siêu thị cũng có thể xuất hiện trong workflowParticipatingPositions[].jobTitle (xem
  // wfPosBuilderJobTitleOptions() ở module-admin-specialperm.js, gộp cả DB.storeJobTitles làm nguồn gợi
  // ý) nhưng deleteStoreJobTitle() trước đây không dọn, để lại cặp "ma" mang chức danh đã xoá — cùng
  // khuôn deleteJobTitle() ở trên (dept KHÔNG áp dụng ở đây — chỉ cascade đúng field jobTitle).
  const prevWfPositions = (DB.workflowParticipatingPositions || []).map(p => ({ ...p }));
  DB.storeJobTitles = DB.storeJobTitles.filter(t => t.label !== label);
  const wfPositionsChanged = (DB.workflowParticipatingPositions || []).some(p => p.jobTitle === label);
  if (wfPositionsChanged) DB.workflowParticipatingPositions = (DB.workflowParticipatingPositions || []).filter(p => p.jobTitle !== label);
  const [saved, savedWfPositions] = await Promise.all([
    syncStorage('storeJobTitles', { baseline: prevList, arrayKeyFn: (t) => t.label }), wfPositionsChanged ? syncStorage('workflowParticipatingPositions', { baseline: prevWfPositions, arrayKeyFn: encodeWfPositionPair }) : Promise.resolve(true)
  ]);
  if (!saved || !savedWfPositions) {
    DB.storeJobTitles = prevList; DB.workflowParticipatingPositions = prevWfPositions;
    renderStoreJobTitleList();
    return;
  }
  logSystemAction('USER_MGM', 'DELETE_STORE_JOB_TITLE', `Xóa chức danh siêu thị [${label}]`, 'SUCCESS', label);
  renderStoreJobTitleList();
  populateDropdowns();
}

async function renameStoreJobTitle(label) {
  const ok = await renameCatalogEntryClient('storeJobTitles', label, 'Danh Sách Chức Danh (Siêu Thị)');
  if (ok) { renderStoreJobTitleList(); populateDropdowns(); }
}

function renderStoreJobTitleList() {
  const ul = document.getElementById('storeJobTitleList');
  if (!ul) return;
  ul.innerHTML = renderObjectCatalogBulkBarHtml('storeJobTitles') + (DB.storeJobTitles || []).map(t => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderObjectCatalogBulkCheckboxHtml('storeJobTitles', t.label)}
      <span class="flex-1">${escapeHtml(t.label)}</span>
      <button data-op="renameStoreJobTitle" data-arg0="${escapeHtml(t.label)}" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
      <button data-op="deleteStoreJobTitle" data-arg0="${escapeHtml(t.label)}" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('');
}

// ===== Chức Danh ↔ Cấp Bậc (Gợi ý mặc định, DB.jobTitleGradeDefaults — {jobTitle,jobGrade}[], UNIQUE
// theo jobTitle, 10/2026 theo yêu cầu người dùng): khi Thêm/Sửa Vị Trí ở Cơ Cấu Tổ Chức, chọn/gõ đúng 1
// chức danh đã có trong map này thì ô "Cấp Bậc" TỰ ĐIỀN cấp bậc mặc định — xem
// applyJobTitleGradeDefaultSuggestion() ở module-orgchart.js (đọc THẲNG mảng này, không gọi hàm nào ở
// đây — module-orgchart.js không chắc đã nạp module-admin.js, xem MODULE_LOAD_GROUPS). Vẫn GÕ TỰ DO/SỬA
// TAY được sau khi tự điền — đây chỉ là gợi ý, không phải nguồn sự thật duy nhất.
let editingJobTitleGradeDefaultOriginal = null; // chức danh đang sửa (null = đang ở chế độ Thêm mới)

function jtgdJobTitleOptions() {
  const office = (DB.jobTitles || []).map(t => ({ label: `${t} — HO/Khối VP`, value: t }));
  const store = (DB.storeJobTitles || []).map(t => t.label).filter(Boolean).map(t => ({ label: `${t} — Siêu Thị`, value: t }));
  return [...office, ...store];
}

// Ô "Chức Danh" hiện nhãn CÓ hậu tố nguồn (" — HO/Khối VP"/" — Siêu Thị", xem jtgdJobTitleOptions() trên)
// để phân biệt khi 2 danh mục trùng tên — PHẢI resolve về giá trị chức danh THUẦN (không hậu tố) trước
// khi lưu, nếu không DB.jobTitleGradeDefaults sẽ lưu nhầm nguyên chuỗi nhãn, không bao giờ khớp được
// jobTitle thật ở orgChartNodeJobTitleInput (applyJobTitleGradeDefaultSuggestion(), module-orgchart.js).
// Bắt buộc gõ-VÀ-CHỌN đúng 1 gợi ý có sẵn (không nhận free-text) — cùng khuôn
// mixedApprovalResolveJobTitleInput() (module-workflow.js).
function jtgdResolveJobTitleInput(rawValue) {
  const match = jtgdJobTitleOptions().find(o => o.label === String(rawValue || '').trim());
  return match ? match.value : null;
}

function cancelEditJobTitleGradeDefault() {
  editingJobTitleGradeDefaultOriginal = null;
  const jt = document.getElementById('txtJtgdJobTitle'); if (jt) jt.value = '';
  const jg = document.getElementById('txtJtgdJobGrade'); if (jg) jg.value = '';
  const btn = document.getElementById('btnJtgdSubmit'); if (btn) btn.innerText = 'Thêm';
  const cancelBtn = document.getElementById('btnJtgdCancelEdit'); if (cancelBtn) cancelBtn.classList.add('hidden');
}

function editJobTitleGradeDefault(jobTitle) {
  const row = (DB.jobTitleGradeDefaults || []).find(r => r.jobTitle === jobTitle);
  if (!row) return;
  editingJobTitleGradeDefaultOriginal = jobTitle;
  // Ô nhập hiện NHÃN có hậu tố nguồn (" — HO/Khối VP"/" — Siêu Thị") — prefill đúng nhãn đó, không phải
  // giá trị thuần đã lưu, nếu không jtgdResolveJobTitleInput() lúc Lưu sẽ không khớp được gợi ý nào.
  const opt = jtgdJobTitleOptions().find(o => o.value === row.jobTitle);
  document.getElementById('txtJtgdJobTitle').value = opt ? opt.label : row.jobTitle;
  document.getElementById('txtJtgdJobGrade').value = row.jobGrade;
  document.getElementById('btnJtgdSubmit').innerText = 'Lưu';
  document.getElementById('btnJtgdCancelEdit').classList.remove('hidden');
}

async function saveJobTitleGradeDefault(e) {
  e.preventDefault();
  const jobTitle = jtgdResolveJobTitleInput(document.getElementById('txtJtgdJobTitle').value);
  const jobGrade = document.getElementById('txtJtgdJobGrade').value.trim();
  if (!jobTitle) return alert('Gõ và CHỌN đúng 1 chức danh có sẵn trong danh sách gợi ý (HO/Khối VP hoặc Siêu Thị).');
  if (!jobGrade) return;
  const list = DB.jobTitleGradeDefaults || (DB.jobTitleGradeDefaults = []);
  const isEdit = editingJobTitleGradeDefaultOriginal != null;
  if (isEdit) {
    const idx = list.findIndex(r => r.jobTitle === editingJobTitleGradeDefaultOriginal);
    if (idx === -1) { cancelEditJobTitleGradeDefault(); renderJobTitleGradeDefaultList(); return; }
    // Đổi luôn tên chức danh (không chỉ cấp bậc) -> tự kiểm trùng với 1 dòng KHÁC (không phải chính nó).
    if (jobTitle !== editingJobTitleGradeDefaultOriginal && list.some(r => r.jobTitle === jobTitle)) {
      return alert(`Chức danh "${jobTitle}" đã có cấp bậc mặc định khác — sửa trực tiếp dòng đó thay vì tạo trùng.`);
    }
    const snapshot = list.map(r => ({ ...r }));
    list[idx] = { jobTitle, jobGrade };
    const saved = await syncStorage('jobTitleGradeDefaults', { baseline: snapshot, arrayKeyFn: (r) => r.jobTitle });
    if (!saved) { DB.jobTitleGradeDefaults = snapshot; return; }
    logSystemAction('USER_MGM', 'UPDATE_JOB_TITLE_GRADE_DEFAULT', `Sửa cấp bậc mặc định [${jobTitle}] -> "${jobGrade}"`, 'SUCCESS', jobTitle);
  } else {
    if (list.some(r => r.jobTitle === jobTitle)) {
      return alert(`Chức danh "${jobTitle}" đã có cấp bậc mặc định — bấm "✏️ Sửa" ở dòng đó để đổi, không thêm trùng.`);
    }
    const prevJtgdAdd = list.map(r => ({ ...r }));
    list.push({ jobTitle, jobGrade });
    const saved = await syncStorage('jobTitleGradeDefaults', { baseline: prevJtgdAdd, arrayKeyFn: (r) => r.jobTitle });
    if (!saved) { DB.jobTitleGradeDefaults = prevJtgdAdd; return; }
    logSystemAction('USER_MGM', 'ADD_JOB_TITLE_GRADE_DEFAULT', `Thêm cấp bậc mặc định [${jobTitle}] = "${jobGrade}"`, 'SUCCESS', jobTitle);
  }
  cancelEditJobTitleGradeDefault();
  renderJobTitleGradeDefaultList();
}

async function deleteJobTitleGradeDefault(jobTitle) {
  if (!confirm(`Xoá cấp bậc mặc định của chức danh "${jobTitle}"? (Chỉ xoá gợi ý tự điền — KHÔNG đổi cấp bậc đã lưu sẵn ở các vị trí Cơ Cấu Tổ Chức hiện có.)`)) return;
  const prevList = (DB.jobTitleGradeDefaults || []).map(r => ({ ...r }));
  DB.jobTitleGradeDefaults = prevList.filter(r => r.jobTitle !== jobTitle);
  const saved = await syncStorage('jobTitleGradeDefaults', { baseline: prevList, arrayKeyFn: (r) => r.jobTitle });
  if (!saved) { DB.jobTitleGradeDefaults = prevList; renderJobTitleGradeDefaultList(); return; }
  logSystemAction('USER_MGM', 'DELETE_JOB_TITLE_GRADE_DEFAULT', `Xoá cấp bậc mặc định [${jobTitle}]`, 'SUCCESS', jobTitle);
  if (editingJobTitleGradeDefaultOriginal === jobTitle) cancelEditJobTitleGradeDefault();
  renderJobTitleGradeDefaultList();
}

function renderJobTitleGradeDefaultList() {
  const ul = document.getElementById('jobTitleGradeDefaultList');
  if (!ul) return;
  sddSetOptions('jtgdJobTitleDatalist', jtgdJobTitleOptions());
  sddSetOptions('jtgdJobGradeDatalist', (DB.jobGrades || []).map(g => ({ label: g, value: g })));
  const list = (DB.jobTitleGradeDefaults || []).slice().sort((a, b) => a.jobTitle.localeCompare(b.jobTitle, 'vi'));
  ul.innerHTML = renderObjectCatalogBulkBarHtml('jobTitleGradeDefaults') + (list.length ? list.map(row => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderObjectCatalogBulkCheckboxHtml('jobTitleGradeDefaults', row.jobTitle)}
      <span class="flex-1"><b>${escapeHtml(row.jobTitle)}</b> → <span class="text-fuchsia-700 font-bold">${escapeHtml(row.jobGrade)}</span></span>
      <button data-op="editJobTitleGradeDefault" data-arg0="${escapeHtml(row.jobTitle)}" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
      <button data-op="deleteJobTitleGradeDefault" data-arg0="${escapeHtml(row.jobTitle)}" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('') : `<li class="p-3 text-center text-gray-400 italic text-xs">Chưa có cấu hình nào.</li>`);
}

// ===== Vị Trí Làm Việc (DB.positionTypes, 10/2026) — danh mục MỞ thay 2 giá trị cứng HO/STORE, xem
// defaults.js + routes/positionTypes.js. Khác 2 khối trên (mảng chuỗi/{label} phẳng, ghi qua
// syncStorage() thường + rename qua /api/admin/renameCatalogEntry): mỗi phần tử ở đây là 1 OBJECT
// {key,label,builtin,locations[],jobTitles[]} — CRUD (tạo/đổi tên nhãn/xoá 1 Vị Trí, thêm/xoá/đổi tên 1
// địa điểm hay chức danh CON của Vị Trí đó) đều đi qua route riêng /api/admin/position-types/* (đổi
// tên CÓ cascade, tạo/xoá server tự kiểm tra ràng buộc — không dùng syncStorage('positionTypes') trực
// tiếp như stores/depts, xem routes/positionTypes.js). =====
async function createPositionType(e) {
  e.preventDefault();
  const label = document.getElementById('txtPositionTypeName').value.trim();
  if (!label) return;
  try {
    const res = await fetch('/api/admin/position-types', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    DB.positionTypes = body.positionTypes;
    logSystemAction('USER_MGM', 'ADD_POSITION_TYPE', `Thêm Vị Trí Làm Việc mới [${label}]`, 'SUCCESS', label);
    document.getElementById('txtPositionTypeName').value = '';
    renderPositionTypeList();
    populateUserPosTypeOptions();
  } catch (err) {
    alert(`⛔ Không thể thêm Vị Trí Làm Việc: ${err.message}`);
  }
}

async function renamePositionTypeLabel(key, currentLabel) {
  const newLabel = String(prompt(`Nhập tên hiển thị mới cho "${currentLabel}":`, currentLabel) || '').trim();
  if (!newLabel || newLabel === currentLabel) return;
  try {
    const res = await fetch(`/api/admin/position-types/${encodeURIComponent(key)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: newLabel })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    DB.positionTypes = body.positionTypes;
    logSystemAction('USER_MGM', 'RENAME_POSITION_TYPE', `Đổi tên hiển thị Vị Trí Làm Việc [${currentLabel}] → [${newLabel}]`, 'SUCCESS', newLabel);
    renderPositionTypeList();
    populateUserPosTypeOptions();
  } catch (err) {
    alert(`⛔ Lỗi đổi tên: ${err.message}`);
  }
}

async function deletePositionType(key, label) {
  if (!confirm(`Xoá hẳn Vị Trí Làm Việc "${label}" (kèm toàn bộ danh sách Địa Điểm/Chức Danh riêng của Vị Trí này)?\n\nBị chặn nếu đang có tài khoản gán Vị Trí này.`)) return;
  try {
    const res = await fetch(`/api/admin/position-types/${encodeURIComponent(key)}`, { method: 'DELETE' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    DB.positionTypes = body.positionTypes;
    logSystemAction('USER_MGM', 'DELETE_POSITION_TYPE', `Xóa Vị Trí Làm Việc [${label}]`, 'SUCCESS', label);
    renderPositionTypeList();
    populateUserPosTypeOptions();
  } catch (err) {
    alert(`⛔ Không thể xoá: ${err.message}`);
  }
}

// Thêm/xoá 1 địa điểm hoặc chức danh con — KHÔNG cascade (thêm/xoá không đụng dữ liệu đã có ở nơi khác,
// cùng khuôn addStoreToCatalog()/deleteStore()) nên ghi thẳng qua syncStorage('positionTypes') như mọi
// danh mục mảng phẳng đơn giản khác, không cần route riêng.
// data-op-submit LUÔN gọi fn(e) — KHÔNG đọc data-arg0/arg1 như data-op/data-op-change (xem
// cspDispatchOp() ở core.js) — đọc trực tiếp qua e.target.dataset (thuộc tính data-* chuẩn HTML5) thay
// vì tham số vị trí.
async function addPositionTypeEntry(e) {
  const key = e.target.dataset.arg0;
  const field = e.target.dataset.arg1;
  const inputId = field === 'locations' ? `txtPositionTypeLocation_${key}` : `txtPositionTypeJobTitle_${key}`;
  const input = document.getElementById(inputId);
  const value = (input?.value || '').trim();
  if (!value) return;
  const t = DB.positionTypes.find(x => x.key === key);
  if (!t) return;
  const list = t[field] || (t[field] = []);
  if (list.includes(value)) return alert('Giá trị đã tồn tại!');
  const prevPositionTypes = DB.positionTypes.map(x => ({ ...x, locations: [...(x.locations || [])], jobTitles: [...(x.jobTitles || [])] }));
  list.push(value);
  const saved = await syncStorage('positionTypes', { baseline: prevPositionTypes, arrayKeyFn: (x) => x.key });
  if (!saved) { t[field] = list.filter(v => v !== value); return; }
  logSystemAction('USER_MGM', 'ADD_POSITION_TYPE_ENTRY', `Thêm ${field === 'locations' ? 'địa điểm' : 'chức danh'} [${value}] vào Vị Trí Làm Việc [${t.label}]`, 'SUCCESS', value);
  input.value = '';
  renderPositionTypeList();
  populateDropdowns();
}
async function deletePositionTypeEntry(key, field, value) {
  if (!confirmCatalogValueDeletion(field === 'locations' ? 'địa điểm' : 'chức danh', value, 'Tài khoản/hồ sơ đang dùng giá trị này (nếu có) sẽ thành tham chiếu treo.')) return;
  const t = DB.positionTypes.find(x => x.key === key);
  if (!t) return;
  const prevList = [...(t[field] || [])];
  const prevPositionTypes = DB.positionTypes.map(x => ({ ...x, locations: [...(x.locations || [])], jobTitles: [...(x.jobTitles || [])] }));
  t[field] = prevList.filter(v => v !== value);
  const saved = await syncStorage('positionTypes', { baseline: prevPositionTypes, arrayKeyFn: (x) => x.key });
  if (!saved) { t[field] = prevList; renderPositionTypeList(); return; }
  logSystemAction('USER_MGM', 'DELETE_POSITION_TYPE_ENTRY', `Xóa ${field === 'locations' ? 'địa điểm' : 'chức danh'} [${value}] khỏi Vị Trí Làm Việc [${t.label}]`, 'SUCCESS', value);
  renderPositionTypeList();
  populateDropdowns();
}
// Đổi tên 1 địa điểm/chức danh con — CÓ cascade (route riêng, xem routes/positionTypes.js).
async function renamePositionTypeEntry(key, field, oldValue) {
  const t = DB.positionTypes.find(x => x.key === key);
  const newValue = String(prompt(`Nhập tên mới cho "${oldValue}":`, oldValue) || '').trim();
  if (!newValue || newValue === oldValue) return;
  const endpoint = field === 'locations' ? 'locations' : 'job-titles';
  try {
    const res = await fetch(`/api/admin/position-types/${encodeURIComponent(key)}/${endpoint}/rename`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oldValue, newValue })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    DB.positionTypes = body.positionTypes;
    if (body.warnings?.length) alert(`⚠️ CẦN XỬ LÝ THÊM:\n${body.warnings.join('\n')}`);
    logSystemAction('USER_MGM', 'RENAME_POSITION_TYPE_ENTRY', `Đổi tên ${field === 'locations' ? 'địa điểm' : 'chức danh'} [${oldValue}] → [${newValue}] (Vị Trí Làm Việc [${t?.label || key}])`, 'SUCCESS', newValue);
    renderPositionTypeList();
    populateDropdowns();
    alert(`✅ Đã đổi tên "${oldValue}" thành "${newValue}" (đã cập nhật mọi hồ sơ/tài khoản liên quan ở máy chủ).\n\nVui lòng TẢI LẠI TRANG để thấy tên mới hiển thị ở toàn bộ màn hình.`);
  } catch (err) {
    alert(`⛔ Lỗi đổi tên: ${err.message}`);
  }
}

// positionTypeBulkSelection — bulk-select-delete RIÊNG (không qua OBJECT_CATALOG_BULK_CONFIG ở core.js)
// vì positionTypes có cấu trúc LỒNG + REST riêng có kiểm tra ràng buộc (chặn xoá nếu đang gán tài
// khoản) + 2 mục builtin (HO/STORE, không được chọn/xoá) — xem chú thích đầy đủ tại
// OBJECT_CATALOG_BULK_CONFIG (core.js). CHỈ áp dụng ở cấp "Vị Trí" (không bulk-delete lồng sâu xuống
// từng Địa Điểm/Chức Danh con — các dòng đó đã có ✏️/Xóa đơn lẻ, số lượng thường rất ít không cần bulk).
const positionTypeBulkSelection = new Set();
function isPositionTypeBulkSelected(key) { return positionTypeBulkSelection.has(key); }
function togglePositionTypeBulkItem(key, el) {
  if (el.checked) positionTypeBulkSelection.add(key); else positionTypeBulkSelection.delete(key);
  renderPositionTypeList();
}
function togglePositionTypeBulkAll(el) {
  positionTypeBulkSelection.clear();
  if (el.checked) (DB.positionTypes || []).filter(t => !t.builtin).forEach(t => positionTypeBulkSelection.add(t.key));
  renderPositionTypeList();
}
function clearPositionTypeBulkSelection() {
  positionTypeBulkSelection.clear();
  renderPositionTypeList();
}
function renderPositionTypeBulkBarHtml() {
  const selectable = (DB.positionTypes || []).filter(t => !t.builtin);
  if (!selectable.length) return '';
  const allChecked = selectable.every(t => positionTypeBulkSelection.has(t.key));
  let html = '';
  if (positionTypeBulkSelection.size) {
    html += `<div class="flex items-center justify-between bg-amber-50 border border-amber-300 rounded px-2.5 py-1.5 mb-1 text-[11px]">
      <span class="font-semibold text-gray-700">Đã chọn ${positionTypeBulkSelection.size} Vị Trí Làm Việc</span>
      <div class="flex items-center gap-2">
        <button type="button" data-op="clearPositionTypeBulkSelection" class="text-gray-500 underline">Bỏ chọn</button>
        <button type="button" data-op="bulkDeletePositionTypes" class="bg-red-600 text-white px-2 py-1 rounded font-bold">🗑️ Xoá ${positionTypeBulkSelection.size} Mục Đã Chọn</button>
      </div>
    </div>`;
  }
  html += `<div class="flex items-center gap-2 px-2 py-1 text-[11px] text-gray-400 bg-white rounded border">
    <input type="checkbox" data-op-change="togglePositionTypeBulkAll" data-arg-el="0" ${allChecked ? 'checked' : ''}>
    <span class="italic">Chọn tất cả (trừ 2 Vị Trí mặc định HO/Siêu Thị)</span>
  </div>`;
  return html;
}
async function bulkDeletePositionTypes() {
  const keys = Array.from(positionTypeBulkSelection);
  if (!keys.length) return;
  const items = (DB.positionTypes || []).filter(t => keys.includes(t.key));
  if (!items.length) return;
  const labels = items.map(t => t.label);
  const preview = labels.slice(0, 8).join(', ') + (labels.length > 8 ? `... (+${labels.length - 8})` : '');
  if (!confirm(`Xoá ${items.length} Vị Trí Làm Việc đã chọn (kèm toàn bộ Địa Điểm/Chức Danh riêng của từng Vị Trí)?\n\n${preview}\n\nVị Trí nào đang có tài khoản gán sẽ TỰ ĐỘNG BỊ BỎ QUA (không xoá được), các Vị Trí còn lại vẫn xoá bình thường.`)) return;

  let okCount = 0;
  const failed = [];
  for (const t of items) {
    try {
      const res = await fetch(`/api/admin/position-types/${encodeURIComponent(t.key)}`, { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      DB.positionTypes = body.positionTypes;
      okCount++;
    } catch (err) {
      failed.push(`${t.label} (${err.message})`);
    }
  }
  if (okCount) logSystemAction('USER_MGM', 'BULK_DELETE_POSITION_TYPE', `Xóa ${okCount} Vị Trí Làm Việc: ${labels.join(', ')}`, 'SUCCESS', String(okCount));
  positionTypeBulkSelection.clear();
  renderPositionTypeList();
  populateUserPosTypeOptions();
  if (failed.length) alert(`⚠️ ${failed.length}/${items.length} Vị Trí KHÔNG xoá được (đang có tài khoản gán Vị Trí đó):\n\n${failed.join('\n')}`);
}

function renderPositionTypeList() {
  const wrap = document.getElementById('positionTypeList');
  if (!wrap) return;
  wrap.innerHTML = renderPositionTypeBulkBarHtml() + (DB.positionTypes || []).map(t => {
    if (t.builtin) {
      return `
      <div class="bg-white rounded border p-2 flex items-center justify-between gap-2">
        <span class="font-semibold text-xs">${escapeHtml(t.label)} <span class="ml-1 inline-block bg-gray-200 text-gray-600 text-[10px] px-1.5 py-0.5 rounded">Mặc định — quản lý ở khối Phòng Ban/Siêu Thị/Chức Danh phía trên</span></span>
        <button data-op="renamePositionTypeLabel" data-arg0="${escapeHtml(t.key)}" data-arg1="${escapeHtml(t.label)}" class="text-blue-600 font-bold hover:underline text-xs whitespace-nowrap">✏️ Đổi tên hiển thị</button>
      </div>`;
    }
    const locRows = (t.locations || []).map(l => `
      <li class="p-1.5 flex justify-between items-center gap-2 hover:bg-gray-50">
        <span class="flex-1">${escapeHtml(l)}</span>
        <button data-op="renamePositionTypeEntry" data-arg0="${escapeHtml(t.key)}" data-arg1="locations" data-arg2="${escapeHtml(l)}" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️</button>
        <button data-op="deletePositionTypeEntry" data-arg0="${escapeHtml(t.key)}" data-arg1="locations" data-arg2="${escapeHtml(l)}" class="text-red-500 font-bold hover:underline">Xóa</button>
      </li>`).join('');
    const jobRows = (t.jobTitles || []).map(j => `
      <li class="p-1.5 flex justify-between items-center gap-2 hover:bg-gray-50">
        <span class="flex-1">${escapeHtml(j)}</span>
        <button data-op="renamePositionTypeEntry" data-arg0="${escapeHtml(t.key)}" data-arg1="jobTitles" data-arg2="${escapeHtml(j)}" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️</button>
        <button data-op="deletePositionTypeEntry" data-arg0="${escapeHtml(t.key)}" data-arg1="jobTitles" data-arg2="${escapeHtml(j)}" class="text-red-500 font-bold hover:underline">Xóa</button>
      </li>`).join('');
    return `
    <div class="bg-white rounded border p-2 space-y-2">
      <div class="flex items-center justify-between gap-2">
        <span class="font-semibold text-xs flex items-center gap-2">
          <input type="checkbox" data-op-change="togglePositionTypeBulkItem" data-arg0="'${escapeHtml(t.key)}'" data-arg-el="1" ${isPositionTypeBulkSelected(t.key) ? 'checked' : ''} class="w-3.5 h-3.5 shrink-0">
          ${escapeHtml(t.label)}
        </span>
        <div class="flex gap-2 text-xs">
          <button data-op="renamePositionTypeLabel" data-arg0="${escapeHtml(t.key)}" data-arg1="${escapeHtml(t.label)}" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Đổi tên</button>
          <button data-op="deletePositionType" data-arg0="${escapeHtml(t.key)}" data-arg1="${escapeHtml(t.label)}" class="text-red-500 font-bold hover:underline">Xóa Vị Trí</button>
        </div>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
        <div>
          <div class="text-[11px] font-semibold text-gray-500 mb-1">📍 Địa Điểm</div>
          <form data-op-submit="addPositionTypeEntry" data-arg0="${escapeHtml(t.key)}" data-arg1="locations" class="flex gap-1 mb-1">
            <input id="txtPositionTypeLocation_${escapeHtml(t.key)}" placeholder="Tên địa điểm mới..." class="border rounded px-1.5 py-1 text-[11px] flex-1">
            <button type="submit" class="bg-violet-600 text-white px-2 rounded text-[11px] font-bold hover:bg-violet-700">Thêm</button>
          </form>
          <ul class="divide-y text-[11px] max-h-28 overflow-y-auto border rounded">${locRows || '<li class="p-1.5 text-gray-400 italic">Chưa có địa điểm nào</li>'}</ul>
        </div>
        <div>
          <div class="text-[11px] font-semibold text-gray-500 mb-1">🎖️ Chức Danh</div>
          <form data-op-submit="addPositionTypeEntry" data-arg0="${escapeHtml(t.key)}" data-arg1="jobTitles" class="flex gap-1 mb-1">
            <input id="txtPositionTypeJobTitle_${escapeHtml(t.key)}" placeholder="Tên chức danh mới..." class="border rounded px-1.5 py-1 text-[11px] flex-1">
            <button type="submit" class="bg-violet-600 text-white px-2 rounded text-[11px] font-bold hover:bg-violet-700">Thêm</button>
          </form>
          <ul class="divide-y text-[11px] max-h-28 overflow-y-auto border rounded">${jobRows || '<li class="p-1.5 text-gray-400 italic">Chưa có chức danh nào</li>'}</ul>
        </div>
      </div>
    </div>`;
  }).join('');
}

// ---------- Excel Vị Trí Làm Việc (10/2026) — nhánh BESPOKE, KHÔNG qua OBJECT_CATALOG_EXCEL_CONFIG (core.js):
// positionTypes có REST riêng (routes/positionTypes.js: server tự sinh key bất biến + kiểm trùng + chặn
// builtin) chứ không ghi đè cả mảng như các danh mục object khác, và 2 mục mặc định HO/STORE (builtin)
// phải bị LOẠI TRỪ khỏi cả Xuất lẫn Nhập. Tải Mẫu/parse: routes/objectCatalogImport.js +
// lib/positionTypesImport.js (server gắn sẵn `action` cho từng dòng: create/rename/update/none).
// Xác nhận Nhập: gọi TUẦN TỰ đúng endpoint hiện có (POST /api/admin/position-types tạo mới, PATCH /:key đổi
// tên hiển thị) -> tải lại DB.positionTypes + version mới nhất -> gộp THÊM Địa Điểm/Chức Danh mới (không
// xoá gì qua Excel) -> lưu ĐÚNG 1 LẦN qua syncStorage('positionTypes') như addPositionTypeEntry(). ----------
let positionTypesImportPreviewState = null; // {fileName, items, errors, totalRows} — kết quả parse gần nhất

const POSITION_TYPES_BUILTIN_KEYS_CLIENT = new Set(['HO', 'STORE']);

// Rows Xuất Excel — CHỈ Vị Trí tự thêm (loại builtin), khớp buildPositionTypesExportRows() ở server.
function buildPositionTypesExportRowsClient() {
  return (DB.positionTypes || []).filter(t => t && !t.builtin && !POSITION_TYPES_BUILTIN_KEYS_CLIENT.has(t.key)).map(t => ({
    label: t.label,
    locations: (t.locations || []).join('; '),
    jobTitles: (t.jobTitles || []).join('; ')
  }));
}

async function exportPositionTypesExcel() {
  await downloadXlsxFromServer('DanhMuc_ViTriLamViec.xlsx', 'Vị Trí Làm Việc', [
    { key: 'label', header: 'Tên Vị Trí' },
    { key: 'locations', header: 'Địa Điểm' },
    { key: 'jobTitles', header: 'Chức Danh' }
  ], buildPositionTypesExportRowsClient());
}

async function downloadPositionTypesTemplate() {
  await downloadFileFromServerGet('/api/admin/position-types/import-template', 'Mau_Vi_Tri_Lam_Viec.xlsx');
}

function positionTypesImportActionHtml(it) {
  const extra = [];
  if (it.newLocations?.length) extra.push(`+${it.newLocations.length} địa điểm`);
  if (it.newJobTitles?.length) extra.push(`+${it.newJobTitles.length} chức danh`);
  const extraTxt = extra.length ? ` (${escapeHtml(extra.join(', '))})` : '';
  if (it.action === 'create') return `<span class="text-emerald-600">✅ Tạo mới</span>${extraTxt}`;
  if (it.action === 'rename') return `<span class="text-blue-600">✏️ Đổi tên từ "${escapeHtml(it.existingLabel || '')}"</span>${extraTxt}`;
  if (it.action === 'update') return `<span class="text-blue-600">➕ Bổ sung</span>${extraTxt}`;
  return '<span class="text-gray-400">— Không đổi</span>';
}

function renderPositionTypesImportPreview() {
  const wrap = document.getElementById('positionTypesImportPreview');
  if (!wrap) return;
  const state = positionTypesImportPreviewState;
  if (!state) { wrap.innerHTML = ''; wrap.classList.add('hidden'); return; }
  const actionable = state.items.filter(it => it.action !== 'none').length;
  const errorsHtml = state.errors.length
    ? `<div class="border border-red-200 bg-red-50 rounded p-1.5 max-h-28 overflow-y-auto"><div class="font-bold text-red-700 mb-0.5">⚠️ ${state.errors.length} lỗi — các dòng này sẽ KHÔNG được nhập:</div><ul class="list-disc pl-4 text-red-700">${state.errors.map(e => `<li>${e.row ? `Dòng ${escapeHtml(String(e.row))}: ` : ''}${escapeHtml(e.message)}</li>`).join('')}</ul></div>`
    : '';
  const tableHtml = state.items.length
    ? `<div class="border rounded max-h-40 overflow-auto bg-white"><table class="w-full text-[11px]"><thead><tr class="bg-gray-100 text-left"><th class="p-1">Tên Vị Trí</th><th class="p-1">Địa Điểm</th><th class="p-1">Chức Danh</th><th class="p-1">Thao Tác</th></tr></thead><tbody>${state.items.map(it => `<tr class="border-t">
        <td class="p-1">${escapeHtml(it.label)}</td>
        <td class="p-1">${escapeHtml((it.locations || []).join('; '))}</td>
        <td class="p-1">${escapeHtml((it.jobTitles || []).join('; '))}</td>
        <td class="p-1">${positionTypesImportActionHtml(it)}</td>
      </tr>`).join('')}</tbody></table></div>`
    : '';
  wrap.innerHTML = `${errorsHtml}${tableHtml}
    <div class="flex gap-2">
      ${actionable ? `<button type="button" data-op="confirmPositionTypesImport" class="flex-1 bg-violet-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-violet-700">✅ Xác Nhận Nhập (${actionable} Vị Trí)</button>` : ''}
      <button type="button" data-op="cancelPositionTypesImport" class="bg-gray-200 text-gray-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-300">Huỷ</button>
    </div>`;
  wrap.classList.remove('hidden');
}

async function onPositionTypesImportFileChange(event) {
  const file = event.target.files[0];
  event.target.value = '';
  const statusEl = document.getElementById('positionTypesImportStatus');
  positionTypesImportPreviewState = null;
  renderPositionTypesImportPreview();
  if (!file) { if (statusEl) statusEl.innerText = ''; return; }
  if (statusEl) statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/admin/position-types/parse-import', { method: 'POST', body: formData });
    if (res.status === 401) return handleSessionExpired();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    positionTypesImportPreviewState = { fileName: data.fileName || file.name, items: data.items || [], errors: data.errors || [], totalRows: data.totalRows || 0 };
    const count = (a) => positionTypesImportPreviewState.items.filter(it => it.action === a).length;
    if (statusEl) {
      statusEl.innerText = `📄 "${positionTypesImportPreviewState.fileName}": ${count('create')} tạo mới, ${count('rename')} đổi tên, ${count('update')} bổ sung, ${count('none')} không đổi` +
        (positionTypesImportPreviewState.errors.length ? `, ${positionTypesImportPreviewState.errors.length} lỗi` : '') + ' — kiểm tra rồi bấm Xác Nhận.';
    }
    renderPositionTypesImportPreview();
  } catch (err) {
    if (statusEl) statusEl.innerText = `⛔ ${err.message}`;
  }
}

function cancelPositionTypesImport() {
  positionTypesImportPreviewState = null;
  renderPositionTypesImportPreview();
  const statusEl = document.getElementById('positionTypesImportStatus');
  if (statusEl) statusEl.innerText = '';
}

async function positionTypesApiCall(url, method, payload) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

async function confirmPositionTypesImport() {
  const state = positionTypesImportPreviewState;
  const statusEl = document.getElementById('positionTypesImportStatus');
  if (!state) return;
  const todo = state.items.filter(it => it.action !== 'none');
  if (!todo.length) return;
  const failures = [];
  const applied = []; // {key, locations, jobTitles} — dòng đã tạo/đổi tên thành công (hoặc chỉ bổ sung)
  let created = 0, renamed = 0;
  // 1) Tạo mới / đổi tên hiển thị — TUẦN TỰ qua đúng route hiện có (server tự kiểm trùng/chặn builtin).
  for (const it of todo) {
    try {
      let key = it.existingKey;
      if (it.action === 'create') {
        const body = await positionTypesApiCall('/api/admin/position-types', 'POST', { label: it.label });
        DB.positionTypes = body.positionTypes;
        key = (body.positionTypes.find(t => t.key === it.key) || body.positionTypes.find(t => t.label === it.label))?.key || it.key;
        created++;
      } else if (it.action === 'rename') {
        const body = await positionTypesApiCall(`/api/admin/position-types/${encodeURIComponent(it.existingKey)}`, 'PATCH', { label: it.label });
        DB.positionTypes = body.positionTypes;
        renamed++;
      }
      applied.push({ key, locations: it.locations || [], jobTitles: it.jobTitles || [] });
    } catch (err) {
      failures.push(`"${it.label}": ${err.message}`);
    }
  }
  // 2) Tải lại bản mới nhất + version (các route trên vừa ghi positionTypes -> version cũ trong
  // DB._versions đã lỗi thời, lưu tiếp bằng version cũ sẽ bị 409 giả).
  try {
    const res = await fetch('/api/data/positionTypes');
    if (res.ok) {
      const fresh = await res.json();
      const etag = res.headers.get('ETag');
      if (Array.isArray(fresh)) DB.positionTypes = fresh;
      if (etag) DB._versions.positionTypes = etag;
    }
  } catch (e) { /* mất mạng — vẫn thử lưu với dữ liệu đang có, syncStorage() tự báo lỗi nếu xung đột */ }
  // 3) Gộp THÊM địa điểm/chức danh mới (không xoá), lưu ĐÚNG 1 LẦN.
  const prev = DB.positionTypes;
  let addedEntries = 0;
  // Builtin (HO/STORE) giữ NGUYÊN đối tượng — không thêm field locations/jobTitles vào 2 mục đó.
  const next = (DB.positionTypes || []).map(t => (t.builtin ? t : { ...t, locations: [...(t.locations || [])], jobTitles: [...(t.jobTitles || [])] }));
  applied.forEach(a => {
    const t = next.find(x => x.key === a.key && !x.builtin);
    if (!t) return;
    ['locations', 'jobTitles'].forEach(field => {
      const have = new Set(t[field].map(v => String(v).toLowerCase()));
      a[field].forEach(v => {
        if (have.has(String(v).toLowerCase())) return;
        have.add(String(v).toLowerCase());
        t[field].push(v);
        addedEntries++;
      });
    });
  });
  if (addedEntries) {
    DB.positionTypes = next;
    const ok = await syncStorage('positionTypes', { baseline: prev, arrayKeyFn: (x) => x.key });
    if (!ok) { DB.positionTypes = prev; failures.push('Lưu Địa Điểm/Chức Danh mới thất bại'); addedEntries = 0; }
  }
  logSystemAction('USER_MGM', 'IMPORT_POSITION_TYPES', `Nhập Excel Vị Trí Làm Việc: tạo ${created}, đổi tên ${renamed}, thêm ${addedEntries} địa điểm/chức danh${failures.length ? `, ${failures.length} lỗi` : ''}`, failures.length ? 'WARNING' : 'SUCCESS', String(created));
  positionTypesImportPreviewState = null;
  renderPositionTypesImportPreview();
  renderPositionTypeList();
  populateUserPosTypeOptions();
  populateDropdowns();
  if (statusEl) statusEl.innerText = `✅ Đã tạo ${created}, đổi tên ${renamed} Vị Trí, thêm ${addedEntries} địa điểm/chức danh.` + (failures.length ? ` ⚠️ ${failures.length} lỗi.` : '');
  if (failures.length) alert(`⚠️ Một số dòng không nhập được:\n- ${failures.join('\n- ')}`);
}

// Cập nhật lại các dropdown chọn "Loại đào tạo" bên module Đào Tạo (module-internalcomms-daotao.js,
// cụm lazy-load RIÊNG, KHÔNG còn gộp chung cụm với admin.js — xem chú thích Hạ tầng: nạp module theo
// cụm ở core.js) sau khi thêm/xoá danh mục ở màn "Quản Trị > Quản Lý Danh Mục" này. Màn hình NÀY (nút
// bấm, danh sách renderTrainingCategoryList()) hoàn toàn tự thân trong admin.js, không cần daotao.js đã
// nạp hay chưa — chỉ CÁC DROPDOWN Ở NƠI KHÁC (module Đào Tạo, nếu đã từng mở trong phiên) mới cần đồng
// bộ ngay, nên dùng ensureFnReady() thay vì gọi thẳng populateTrainingCategorySelects() — tránh buộc
// admin.js phải kéo theo cả module Đào Tạo (205KB) chỉ để có sẵn 1 hàm ít khi thực sự cần gọi ngay lúc
// đó (đa số trường hợp module Đào Tạo còn chưa mở trong phiên nên các dropdown đó chưa hiện ra để cần
// đồng bộ gấp — lần sau người dùng mở module Đào Tạo, populateTrainingCategorySelects() tự chạy lại với
// dữ liệu mới nhất qua đường render bình thường của module đó).
function syncTrainingCategorySelectsIfLoaded() {
  ensureFnReady('populateTrainingCategorySelects').then(() => {
    if (typeof window.populateTrainingCategorySelects === 'function') window.populateTrainingCategorySelects();
  }).catch(() => { /* module Đào Tạo chưa từng mở/không tải được — bỏ qua, không ảnh hưởng màn hình này */ });
}

async function saveTrainingCategory(e) {
  e.preventDefault();
  const name = document.getElementById('txtTrainingCategoryName').value.trim();
  if (DB.trainingCategories.includes(name)) return alert('Loại đào tạo đã tồn tại!');
  const prevTrainingCategoriesAdd = [...DB.trainingCategories];
  DB.trainingCategories.push(name);
  const saved = await syncStorage('trainingCategories', { baseline: prevTrainingCategoriesAdd });
  if (!saved) { DB.trainingCategories = prevTrainingCategoriesAdd; return; }
  logSystemAction('USER_MGM', 'ADD_TRAINING_CATEGORY', `Thêm loại đào tạo mới [${name}]`, 'SUCCESS', name);
  document.getElementById('txtTrainingCategoryName').value = '';
  renderTrainingCategoryList();
  syncTrainingCategorySelectsIfLoaded();
}

async function deleteTrainingCategory(name) {
  if (!confirmCatalogValueDeletion('loại đào tạo', name)) return;
  const prevList = [...DB.trainingCategories];
  DB.trainingCategories = DB.trainingCategories.filter(t => t !== name);
  const saved = await syncStorage('trainingCategories', { baseline: prevList });
  if (!saved) { DB.trainingCategories = prevList; renderTrainingCategoryList(); return; }
  logSystemAction('USER_MGM', 'DELETE_TRAINING_CATEGORY', `Xóa loại đào tạo [${name}]`, 'SUCCESS', name);
  renderTrainingCategoryList();
  syncTrainingCategorySelectsIfLoaded();
}

function renderTrainingCategoryList() {
  const ul = document.getElementById('trainingCategoryList');
  if (!ul) return;
  ul.innerHTML = renderCatalogBulkBarHtml('trainingCategories') + DB.trainingCategories.map(t => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderCatalogBulkCheckboxHtml('trainingCategories', t)}
      <span class="flex-1">${escapeHtml(t)}</span>
      <button data-op="renameTrainingCategory" data-arg0="'${escapeHtml(t)}'" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
      <button data-op="deleteTrainingCategory" data-arg0="'${escapeHtml(t)}'" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('');
}

async function renameTrainingCategory(name) {
  const ok = await renameCatalogEntryClient('trainingCategories', name, 'Danh Mục Loại Đào Tạo');
  if (ok) { renderTrainingCategoryList(); syncTrainingCategorySelectsIfLoaded(); }
}

// SENSITIVE_CATEGORY_LABELS/SENSITIVE_CATEGORY_SEVERE da chuyen sang core.js (Ha tang: nap module theo
// cum, dot 7) - getMyPendingApprovals() (core-approvalhub.js, luon nap san) goi thang 2 hang so nay.

async function saveSensitiveKeyword(e) {
  e.preventDefault();
  const term = document.getElementById('txtSensitiveKeywordTerm').value.trim();
  const category = document.getElementById('selSensitiveKeywordCategory').value;
  if (DB.sensitiveKeywords.some(k => k.term.toLowerCase() === term.toLowerCase() && k.category === category)) {
    return alert('Từ khoá này đã có trong danh sách!');
  }
  const nextId = (Math.max(0, ...DB.sensitiveKeywords.map(k => k.id)) || 0) + 1;
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả, chụp lại TRƯỚC khi push.
  const prevAdd = DB.sensitiveKeywords.map(k => ({ ...k }));
  DB.sensitiveKeywords.push({ id: nextId, term, category });
  const saved = await syncStorage('sensitiveKeywords', { baseline: prevAdd });
  if (!saved) { DB.sensitiveKeywords = DB.sensitiveKeywords.filter(k => k.id !== nextId); return; }
  logSystemAction('USER_MGM', 'ADD_SENSITIVE_KEYWORD', `Thêm từ khoá nhạy cảm [${term}] (${SENSITIVE_CATEGORY_LABELS[category]})`, 'SUCCESS', term);
  document.getElementById('txtSensitiveKeywordTerm').value = '';
  renderSensitiveKeywordList();
}

async function deleteSensitiveKeyword(id) {
  const kw = DB.sensitiveKeywords.find(k => k.id === id);
  if (!kw || !confirm(`Xóa từ khoá "${kw.term}"?`)) return;
  const prevList = DB.sensitiveKeywords.map(k => ({ ...k }));
  DB.sensitiveKeywords = DB.sensitiveKeywords.filter(k => k.id !== id);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('sensitiveKeywords', { baseline: prevList });
  if (!saved) { DB.sensitiveKeywords = prevList; renderSensitiveKeywordList(); return; }
  logSystemAction('USER_MGM', 'DELETE_SENSITIVE_KEYWORD', `Xóa từ khoá nhạy cảm [${kw.term}]`, 'SUCCESS', kw.term);
  renderSensitiveKeywordList();
}

function renderSensitiveKeywordList() {
  const ul = document.getElementById('sensitiveKeywordList');
  if (!ul) return;
  ul.innerHTML = renderObjectCatalogBulkBarHtml('sensitiveKeywords') + DB.sensitiveKeywords.map(k => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderObjectCatalogBulkCheckboxHtml('sensitiveKeywords', k.id)}
      <span class="flex-1">${escapeHtml(k.term)} <span class="text-[10px] px-1.5 py-0.5 rounded-full ${SENSITIVE_CATEGORY_SEVERE.has(k.category) ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}">${SENSITIVE_CATEGORY_LABELS[k.category] || k.category}</span></span>
      <button data-op="editSensitiveKeyword" data-arg0="${k.id}" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
      <button data-op="deleteSensitiveKeyword" data-arg0="${k.id}" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('');
}

// BUG THẬT đã sửa (rà soát "tất cả các danh mục đều phải sửa được"): trước đây chỉ Thêm/Xóa, gõ sai từ
// khoá hoặc chọn nhầm phân loại phải xoá hẳn rồi thêm lại. Sửa CẢ 2 field (term + category) — term qua
// prompt() (khớp UX renameCatalogEntryClient()); category qua 1 prompt() liệt kê số thứ tự (không phải
// <select> vì đây là hộp thoại prompt() thuần, không dựng modal riêng cho việc nhỏ này).
async function editSensitiveKeyword(id) {
  const kw = DB.sensitiveKeywords.find(k => k.id === id);
  if (!kw) return;
  const newTerm = prompt('Từ khoá:', kw.term);
  if (newTerm === null) return;
  const trimmedTerm = newTerm.trim();
  if (!trimmedTerm) return alert('⛔ Từ khoá không được để trống.');

  const categoryKeys = Object.keys(SENSITIVE_CATEGORY_LABELS);
  const menu = categoryKeys.map((k, i) => `${i + 1}. ${SENSITIVE_CATEGORY_LABELS[k]}`).join('\n');
  const currentIdx = categoryKeys.indexOf(kw.category);
  const choice = prompt(`Phân loại:\n${menu}`, String(currentIdx >= 0 ? currentIdx + 1 : 1));
  if (choice === null) return;
  const choiceIdx = parseInt(choice, 10) - 1;
  if (!Number.isInteger(choiceIdx) || choiceIdx < 0 || choiceIdx >= categoryKeys.length) {
    return alert('⛔ Số phân loại không hợp lệ.');
  }
  const newCategory = categoryKeys[choiceIdx];

  if (trimmedTerm === kw.term && newCategory === kw.category) return;
  if (DB.sensitiveKeywords.some(k => k.id !== id && k.term.toLowerCase() === trimmedTerm.toLowerCase() && k.category === newCategory)) {
    return alert('⛔ Từ khoá này đã có trong danh sách.');
  }
  const snapshot = DB.sensitiveKeywords.map(k => ({ ...k }));
  DB.sensitiveKeywords = DB.sensitiveKeywords.map(k => (k.id === id ? { ...k, term: trimmedTerm, category: newCategory } : k));
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('sensitiveKeywords', { baseline: snapshot });
  if (!saved) { DB.sensitiveKeywords = snapshot; renderSensitiveKeywordList(); return; }
  logSystemAction('USER_MGM', 'EDIT_SENSITIVE_KEYWORD', `Sửa từ khoá nhạy cảm [${kw.term}] → [${trimmedTerm}] (${SENSITIVE_CATEGORY_LABELS[newCategory]})`, 'SUCCESS', trimmedTerm);
  renderSensitiveKeywordList();
}

async function saveCat(e) {
  e.preventDefault();
  const name = document.getElementById('txtCatName').value.trim();
  if (DB.cats.includes(name)) return alert('Loại tài liệu đã tồn tại!');
  const prevCatsAdd = [...DB.cats];
  DB.cats.push(name);
  const saved = await syncStorage('cats', { baseline: prevCatsAdd });
  if (!saved) { DB.cats = prevCatsAdd; return; }
  logSystemAction('USER_MGM', 'ADD_CAT', `Thêm loại tài liệu mới [${name}]`, 'SUCCESS', name);
  document.getElementById('txtCatName').value = '';
  renderCatList();
  populateDropdowns();
}

async function deleteCat(name) {
  if (!confirmCatalogValueDeletion('loại tài liệu', name, 'Viết tắt loại tài liệu (dùng sinh Mã Tài Liệu) của loại này cũng bị xoá theo.')) return;
  const prevCats = [...DB.cats];
  const prevAbbrs = { ...DB.docCatAbbrs };
  DB.cats = DB.cats.filter(c => c !== name);
  delete DB.docCatAbbrs[name];
  const [savedCats, savedAbbrs] = await Promise.all([syncStorage('cats', { baseline: prevCats }), syncStorage('docCatAbbrs', { baseline: prevAbbrs })]);
  if (!savedCats || !savedAbbrs) {
    DB.cats = prevCats; DB.docCatAbbrs = prevAbbrs;
    renderCatList();
    return;
  }
  logSystemAction('USER_MGM', 'DELETE_CAT', `Xóa loại tài liệu [${name}]`, 'SUCCESS', name);
  renderCatList();
  populateDropdowns();
}

// Viết tắt Phân loại tài liệu (dùng sinh Mã Tài Liệu, xem generateDocCode()) — tự suy ra mặc định nếu
// admin chưa từng sửa, áp dụng ngay không cần duyệt.
async function updateCatAbbr(name, value) {
  const prevAbbrs = { ...DB.docCatAbbrs };
  const abbr = (value || '').trim().toUpperCase();
  if (!abbr) delete DB.docCatAbbrs[name];
  else DB.docCatAbbrs[name] = abbr;
  const saved = await syncStorage('docCatAbbrs', { baseline: prevAbbrs });
  if (!saved) { DB.docCatAbbrs = prevAbbrs; renderCatList(); return; }
  logSystemAction('USER_MGM', 'UPDATE_CAT_ABBR', `Cập nhật viết tắt phân loại tài liệu [${name}] = "${abbr}"`, 'SUCCESS', name);
}

function renderCatList() {
  const ul = document.getElementById('catList');
  if (!ul) return;
  ul.innerHTML = renderCatalogBulkBarHtml('cats') + DB.cats.map(c => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderCatalogBulkCheckboxHtml('cats', c)}
      <span class="flex-1">${escapeHtml(c)}</span>
      <input value="${escapeHtml(getDocCatAbbr(c))}" data-op-change="updateCatAbbr" data-arg0="'${escapeHtml(c)}'" data-arg-value="1" title="Viết tắt (dùng sinh Mã Tài Liệu)" class="w-16 border rounded px-1 py-0.5 text-center text-[11px] font-mono uppercase">
      <button data-op="renameCat" data-arg0="'${escapeHtml(c)}'" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
      <button data-op="deleteCat" data-arg0="'${escapeHtml(c)}'" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('');
}

// Cùng lý do renameDept() ở trên — dùng route có cascade riêng (cascadeCatRename() cập nhật docs.cat +
// dời key docCatAbbrs, xem lib/catalogRename.js).
async function renameCat(name) {
  const ok = await renameCatalogEntryClient('cats', name, 'Phân Loại Tài Liệu');
  if (ok) { renderCatList(); populateDropdowns(); }
}

// Viết tắt Loại Pháp Lý hợp đồng (dùng sinh Mã Hợp Đồng, xem generateContractCode()) — tự suy ra mặc
// định nếu admin chưa từng sửa, áp dụng ngay không cần duyệt. Danh sách DB.contractTypes tự THÊM/BỚT
// ở màn Biểu Mẫu (không có nút Thêm/Xóa riêng ở đây) — nhưng ĐỔI TÊN 1 lựa chọn ĐÃ CÓ thì PHẢI qua nút
// "✏️ Sửa" ngay dưới đây (renameContractType()), KHÔNG sửa trực tiếp trong danh sách lựa chọn ở Biểu
// Mẫu (saveCoreFieldOptionsList() ở core.js chỉ ghi đè thẳng mảng, không cascade contractTypeAbbrs/
// contracts.type — xem cascadeContractTypeRename() ở lib/catalogRename.js).
async function updateContractTypeAbbr(name, value) {
  const prevAbbrs = { ...DB.contractTypeAbbrs };
  const abbr = (value || '').trim().toUpperCase();
  if (!abbr) delete DB.contractTypeAbbrs[name];
  else DB.contractTypeAbbrs[name] = abbr;
  const saved = await syncStorage('contractTypeAbbrs', { baseline: prevAbbrs });
  if (!saved) { DB.contractTypeAbbrs = prevAbbrs; renderContractTypeAbbrList(); return; }
  logSystemAction('USER_MGM', 'UPDATE_CONTRACT_TYPE_ABBR', `Cập nhật viết tắt loại hợp đồng [${name}] = "${abbr}"`, 'SUCCESS', name);
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "đổi tên Loại Pháp Lý HĐ không cascade
// contractTypeAbbrs/contracts.type"): cùng lý do renameCat()/renameDept() ở trên — dùng route có cascade
// riêng (cascadeContractTypeRename() dời key contractTypeAbbrs + cập nhật contracts.type của mọi hợp
// đồng đang mang tên cũ, xem lib/catalogRename.js) thay vì để admin tự sửa trực tiếp trong danh sách lựa
// chọn ở Biểu Mẫu (ghi đè thẳng, không cascade).
async function renameContractType(name) {
  const ok = await renameCatalogEntryClient('contractTypes', name, 'Loại Pháp Lý HĐ');
  if (ok) { renderContractTypeAbbrList(); populateDropdowns(); }
}

function renderContractTypeAbbrList() {
  const ul = document.getElementById('contractTypeAbbrList');
  if (!ul) return;
  ul.innerHTML = DB.contractTypes.map(t => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      <span class="flex-1">${escapeHtml(t)}</span>
      <input value="${escapeHtml(getContractTypeAbbr(t))}" data-op-change="updateContractTypeAbbr" data-arg0="'${escapeHtml(t)}'" data-arg-value="1" title="Viết tắt (dùng sinh Mã Hợp Đồng)" class="w-16 border rounded px-1 py-0.5 text-center text-[11px] font-mono uppercase">
      <button data-op="renameContractType" data-arg0="'${escapeHtml(t)}'" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
    </li>
  `).join('');
}

// Vẽ danh sách checkbox "Quyền Truy Cập Module" (khối 0.) theo BUSINESS_MODULES — dùng lại cho cả
// form Người dùng (prefix 'p') lẫn form Nhóm phân quyền (prefix 'g') qua tham số containerId/prefix.
// Với module/module con có trong MODULE_TAB_MAP, in thêm các dòng ĐỌC (không phải checkbox mới) liệt
// kê tab con + quyền quyết định + nút "Đi tới" nhảy sang đúng khối 1-18 đang giữ checkbox thật — xem
// MODULE_TAB_MAP/jumpToPermField() phía trên. Trả về '' (không in gì) nếu module không có tab nào cần
// khai — đa số module chỉ cần đúng 1 checkbox "vào được module" là đủ, không phải module nào cũng có tab.
function buildModuleTabNotesHTML(moduleKey) {
  const tabs = MODULE_TAB_MAP[moduleKey];
  if (!tabs || !tabs.length) return '';
  return `
    <div class="mt-1 pl-3 space-y-1 border-l-2 border-violet-200">
      ${tabs.map(t => `
        <div class="flex items-center justify-between gap-2 bg-violet-50 rounded px-2 py-1">
          <span class="text-[10.5px] text-violet-800 leading-snug">
            🏷️ <b>${escapeHtml(t.label)}</b> — ${t.note ? t.note : `hiện ${t.any ? 'nếu có 1 trong' : 'theo quyền'}: ${t.fields.map(f => escapeHtml(f.label)).join(t.any ? ' hoặc ' : ', ')}`}
          </span>
          ${t.badgeKey ? `<button type="button" data-op="jumpToPermField" data-arg0="${escapeHtml(t.badgeKey)}" class="text-[10px] font-bold text-violet-700 hover:underline whitespace-nowrap shrink-0">Đi tới →</button>` : ''}
        </div>
      `).join('')}
    </div>
  `;
}

// Vẽ ĐỆ QUY 1 node + toàn bộ cháu con của nó (độ sâu bất kỳ) — TRƯỚC ĐÂY (tới trước đợt "Mục 0: Quyền
// Truy Cập Module" 10/2026) hàm cha chỉ vẽ ĐÚNG 2 tầng cứng (topLevel + đúng 1 lớp childModules), nên
// module con của module con (VD "trainingLmsDashboard" có parent "internalTraining", bản thân
// "internalTraining" lại có parent "internal" — cây 3 tầng) sẽ KHÔNG BAO GIỜ được vẽ ra dù đã có trong
// BUSINESS_MODULES. Đệ quy tới độ sâu bất kỳ để khớp đúng cây "slide bar > tab con > tab cháu" người
// dùng yêu cầu — vẫn giữ NGUYÊN id checkbox `${prefix}_${key}` ở mọi tầng, nên
// readModuleAccessFromForm()/populateModuleAccessForm()/defaultModuleAccess() không cần đổi gì (đã lặp
// phẳng qua BUSINESS_MODULES, không quan tâm độ sâu).
function renderModuleAccessNode(m, prefix, depth, wrapId) {
  const children = BUSINESS_MODULES.filter(c => c.parent === m.key);
  // Thu nhỏ dần cỡ chữ theo độ sâu (0: module gốc, 1: module con/tab con, 2+: tab cháu) — giúp phân biệt
  // trực quan đúng 3 cấp "slide bar / tab con / tab cháu" ngay trên cây, không cần đọc chú thích.
  const labelCls = depth === 0 ? 'text-gray-700' : (depth === 1 ? 'text-gray-600 text-[11px]' : 'text-gray-500 text-[10.5px] italic');
  // Cặp nút "Chọn tất cả"/"Bỏ chọn" riêng cho ĐÚNG module gốc (depth 0) — tick/bỏ tick toàn bộ module
  // con/cháu nằm trong khối #${wrapId} (xem toggleModuleAccessSubtree() ở dưới), theo yêu cầu người dùng
  // "chọn all tại từng module để mình có thể chọn nhanh".
  const subtreeTogglesHTML = depth === 0 ? `
    <span class="ml-auto flex gap-1.5 text-[10px] font-bold shrink-0">
      <button type="button" data-op="toggleModuleAccessSubtree" data-arg0="${wrapId}" data-arg1="true" class="text-emerald-700 hover:underline">Chọn tất cả</button>
      <button type="button" data-op="toggleModuleAccessSubtree" data-arg0="${wrapId}" data-arg1="false" class="text-gray-500 hover:underline">Bỏ chọn</button>
    </span>
  ` : '';
  return `
    <div class="flex items-center gap-1.5">
      <label class="flex items-center gap-1.5 ${labelCls} cursor-pointer">
        <input type="checkbox" id="${prefix}_${m.key}" checked ${SELF_TAB_OF_MODULE[m.key] ? 'disabled' : `data-op-change="onModuleAccessTick" data-arg0="${prefix}" data-arg1="${m.key}"`}>
        <span>${depth >= 2 ? '↳ ' : ''}${escapeHtml(m.label)}${m.key === 'hrAttendanceApproveTab' ? ' (tự có theo Quy Trình Duyệt)' : SELF_TAB_OF_MODULE[m.key] ? ' (luôn có khi được vào module)' : ''}</span>
      </label>
      ${subtreeTogglesHTML}
    </div>
    ${buildModuleTabNotesHTML(m.key)}
    ${children.length ? `
      <div class="pl-4 mt-1 space-y-0.5 border-l-2 border-slate-200">
        ${children.map(c => renderModuleAccessNode(c, prefix, depth + 1, wrapId)).join('')}
      </div>
    ` : ''}
  `;
}
// RELOCATED_MODULE_ACCESS_KEYS (10/2026, theo yêu cầu người dùng "tắt module ở Mục 0 nhưng vẫn khó tìm
// thấy nút bật/tắt đó, cần dễ thấy hơn"): "doc"/"submission"/"contract" là 3 module admin hay cần
// tắt/bật NHẤT trong Mục 0 (gần người dùng cũ hay hỏi "sao tắt Văn Bản Trình ở đây mà vẫn thấy trên
// menu" — thực ra họ đang tìm SAI chỗ, tắt nhầm quyền phẳng bên trong module thay vì đúng checkbox Mục
// 0). Giải pháp ĐÃ XÁC NHẬN: KHÔNG đổi cơ chế (vẫn 1 cây Mục 0 duy nhất quyết định hiển thị menu), chỉ
// DI CHUYỂN (không sao chép) đúng 3 node checkbox này ra khỏi cây chung, đặt NGAY ĐẦU khối phân quyền
// riêng của từng module (📂 2. Tài Liệu/📜 3. Văn Bản Trình/📄 4. Hợp Đồng & Giấy Phép ở systemSection.html,
// xem #moduleAccessAnchor_<key>) — admin mở đúng khối quyền của module nào là thấy ngay công tắc
// bật/tắt hiển thị menu của module đó, không cần nhớ tìm ở 1 mục khác. Node DOM + mọi id con cháu GIỮ
// NGUYÊN (chỉ đổi cha trong DOM) nên readModuleAccessFromForm()/populateModuleAccessForm() không cần
// sửa gì — vẫn querySelector theo id như cũ, bất kể node đang nằm ở đâu trên trang.
const RELOCATED_MODULE_ACCESS_KEYS = {
  doc: { anchorId: 'moduleAccessAnchor_doc', noteLabel: '📂 Tài Liệu' },
  submission: { anchorId: 'moduleAccessAnchor_submission', noteLabel: '📜 Văn Bản Trình' },
  contract: { anchorId: 'moduleAccessAnchor_contract', noteLabel: '📄 Hợp Đồng & Giấy Phép' }
};
function relocateModuleAccessNodes(containerId) {
  Object.entries(RELOCATED_MODULE_ACCESS_KEYS).forEach(([key, cfg]) => {
    const anchor = document.getElementById(cfg.anchorId);
    const wrap = document.getElementById(`${containerId}_wrap_${key}`);
    if (!anchor || !wrap) return; // Khối phân quyền module đó chưa render trong DOM lúc này — bỏ qua, không lỗi.
    wrap.insertAdjacentHTML('beforebegin', `<div class="col-span-1 bg-slate-50 px-2 py-1 rounded border text-[11px] text-gray-400 italic">(Đã dời vào khối quyền ${escapeHtml(cfg.noteLabel)} riêng, xem bên dưới)</div>`);
    // el.innerHTML ở trên LUÔN tạo lại node `wrap` MỚI mỗi lượt gọi hàm này — nhưng `anchor` là phần tử
    // tĩnh trong systemSection.html, KHÔNG bị xoá/tạo lại, nên vẫn còn giữ node CŨ từ lượt gọi trước đó
    // (nếu có). Xoá sạch trước khi gắn node mới, tránh tích luỹ nhiều node trùng id qua mỗi lần mở lại
    // form (switchTab vào Hệ Thống nhiều lần, hoặc renderModuleAccessCheckboxes() gọi lại khi Thêm Mới/
    // Sửa 1 user khác).
    anchor.innerHTML = '';
    anchor.appendChild(wrap);
  });
}
function renderModuleAccessCheckboxes(containerId = 'moduleAccessCheckboxes', prefix = 'pModuleAccess') {
  const el = document.getElementById(containerId);
  if (!el) return;
  const topLevel = BUSINESS_MODULES.filter(m => !m.parent);
  // Nút "Chọn tất cả module"/"Bỏ chọn tất cả" (toàn bộ cây, mọi module gốc + con/cháu) + cặp nút riêng
  // từng module gốc (renderModuleAccessNode() ở trên) — theo yêu cầu người dùng (10/2026) để tick/bỏ tick
  // nhanh thay vì phải bấm từng checkbox 1 trong cây ~118 dòng.
  const globalTogglesHTML = `
    <div class="col-span-full flex items-center gap-3 text-xs font-bold pb-1 mb-1 border-b border-slate-200">
      <span class="text-gray-500">Toàn bộ module:</span>
      <button type="button" data-op="toggleModuleAccessSubtree" data-arg0="${containerId}" data-arg1="true" class="text-emerald-700 hover:underline">✅ Chọn tất cả</button>
      <button type="button" data-op="toggleModuleAccessSubtree" data-arg0="${containerId}" data-arg1="false" class="text-gray-500 hover:underline">❌ Bỏ chọn tất cả</button>
    </div>
  `;
  el.innerHTML = globalTogglesHTML + topLevel.map(m => {
    const wrapId = `${containerId}_wrap_${m.key}`;
    return `
    <div id="${wrapId}" class="bg-slate-50 px-2 py-1 rounded border">
      ${renderModuleAccessNode(m, prefix, 0, wrapId)}
    </div>
  `;
  }).join('');
  relocateModuleAccessNodes(containerId);
}

// Tick/bỏ tick HÀNG LOẠT mọi checkbox "0. Quyền Truy Cập Module" nằm TRONG phần tử #wrapId — dùng chung
// cho cả nút toàn cục (wrapId = containerId, toàn bộ cây) lẫn nút riêng từng module gốc (wrapId = khối
// module đó, xem renderModuleAccessCheckboxes()/renderModuleAccessNode() ở trên). checked truyền vào dạng
// chuỗi "true"/"false" (data-arg* luôn là chuỗi) — ép lại thành boolean thật trước khi gán.
// Module cha đang tắt thì module con có tick cũng không vào được: tick con là tick luôn các cấp cha. Tick module thì tick luôn các mục con dành cho nhân viên (STAFF_TABS).
function onModuleAccessTick(prefix, key) {
  const own = document.getElementById(`${prefix}_${key}`); if (!own) return;
  if (!own.checked) return own.closest('label').querySelector('.ma-auto-on')?.remove();
  const autoOn = (cb, note) => { cb.checked = true; cb.closest('label').insertAdjacentHTML('beforeend', `<span class="ma-auto-on text-amber-700 font-bold">(${note})</span>`); };
  const tickStaffTabs = (parent) => BUSINESS_MODULES.filter(m => m.parent === parent && STAFF_TABS.includes(m.key)).forEach(m => { const cb = document.getElementById(`${prefix}_${m.key}`); if (cb && !cb.checked) autoOn(cb, 'vừa tự tick'); tickStaffTabs(m.key); });
  tickStaffTabs(key);
  for (let m = BUSINESS_MODULES.find(x => x.key === key); m?.parent; m = BUSINESS_MODULES.find(x => x.key === m.parent)) {
    const cb = document.getElementById(`${prefix}_${m.parent}`); if (!cb || cb.checked) continue;
    autoOn(cb, 'vừa tự bật, xem lại các mục con khác');
  }
}
function toggleModuleAccessSubtree(wrapId, checked) {
  const wrap = document.getElementById(wrapId);
  if (!wrap) return;
  const isChecked = checked === true || checked === 'true';
  wrap.querySelectorAll('input[type="checkbox"]:not(:disabled)').forEach(cb => { cb.checked = isChecked; });
  wrap.querySelectorAll('.ma-auto-on').forEach(el => el.remove());
}

function readModuleAccessFromForm(prefix = 'pModuleAccess') {
  const ma = {};
  BUSINESS_MODULES.forEach(m => {
    const cb = document.getElementById(`${prefix}_${m.key}`);
    ma[m.key] = cb ? cb.checked : true;
  });
  return ma;
}

function populateModuleAccessForm(moduleAccess, prefix = 'pModuleAccess') {
  const ma = moduleAccess || defaultModuleAccess();
  BUSINESS_MODULES.forEach(m => {
    const cb = document.getElementById(`${prefix}_${m.key}`);
    if (!cb) return;
    cb.checked = !!SELF_TAB_OF_MODULE[m.key] || ma[m.key] !== false; cb.closest('label')?.querySelector('.ma-auto-on')?.remove();
  });
}

// Bảng phòng ban theo module (thay lưới checkbox 2-4 cột cũ) — TRƯỚC ĐÂY mỗi loại quyền (Xem/Tạo mới/
// Tải Xuống...) là 1 cột hẹp riêng, LẶP LẠI toàn bộ danh sách phòng ban trong cột đó nên tên phòng ban
// dài bị "truncate" mất chữ (phản hồi người dùng 9/2026, cùng khuôn bug đã sửa cho danh sách Siêu Thị ở
// task "Phân Quyền: đổi danh sách siêu thị sang widget tìm-kiếm-gõ-chọn"). Giờ đổi bố cục: MỖI DÒNG là 1
// phòng ban (tên chỉ hiện ĐÚNG 1 LẦN, đủ rộng không bị cắt), MỖI CỘT là 1 loại quyền, checkbox nằm ở ô
// giao nhau — khớp <thead> tĩnh đã có sẵn trong systemSection.html (cột "ALL" nằm ngay trên tiêu đề
// cột). `cols` là "prefix ALL" (KHÔNG có hậu tố "Dept") — id checkbox từng dòng vẫn dựng đúng dạng
// `${prefix}Dept_${idx}` như trước (KHÔNG đổi định dạng, vẫn khớp `[id^="pUploadDept_"]` ở
// collectPermsFromForm()/setGroupCheckboxes() trong module-admin-permtree.js, chỉ đổi vị trí hiển thị
// trên DOM) — thêm data-scope-group="<prefix>" để computePermTreeNodeCount() (badge "đã cấp X/Y") tra
// được nhóm KHÔNG cần 1 container DOM riêng bọc đúng 1 cột (không còn khả thi vì các cột giờ nằm CHUNG 1
// hàng <tr>, xem chú thích tại đó).
const PERM_DEPT_TABLES = [
  // LÀM GỌN (10/2026, "6-module"): bỏ luôn cột pUpload ("Tải Lên") khỏi bảng phòng ban — đã chuyển
  // thành 1 công tắc phẳng pUploadAll (boolean, GIỮ NGUYÊN TÊN cũ) riêng, xem khối 📂 2. Tài Liệu trong
  // systemSection.html.
  { tbody: 'pDocDeptTableBody', cols: ['pDocDownload'] },
  // LÀM GỌN (11/2026, "Việc D"): bỏ cột pSubView/pContractView ("Xem") — xem chú thích đầy đủ tại khối
  // 📜 3/📄 4 trong systemSection.html.
  // LÀM GỌN TIẾP (10/2026, "6-module"): bỏ luôn cột pSubCreate ("Tạo mới") khỏi bảng phòng ban — đã
  // chuyển thành 1 công tắc phẳng pSubCreate (boolean) riêng, KHÔNG còn hậu tố All/Dept, xem khối
  // 📜 3. Văn Bản Trình trong systemSection.html.
  { tbody: 'pSubDeptTableBody', cols: ['pSubDownload'] },
  // LÀM GỌN TIẾP (10/2026, "6-module"): bỏ luôn cột pContractCreate ("Tạo mới") khỏi bảng phòng ban —
  // đã chuyển thành 1 công tắc phẳng pContractCreate (boolean) riêng, xem khối 📄 4. Hợp Đồng & Giấy
  // Phép trong systemSection.html.
  { tbody: 'pContractDeptTableBody', cols: ['pContractDownload'] },
  // Phòng Họp (10/2026, đã xác nhận): KHÔNG còn bảng phòng ban — gỡ khỏi danh sách này, xem công tắc
  // phẳng pMeetingBook trong khối "📅 5. Phòng Họp" (systemSection.html).
  // LÀM GỌN TIẾP (10/2026, "6-module"): bỏ luôn cột pCarCreate ("Tạo mới") khỏi bảng phòng ban — đã
  // chuyển thành 1 công tắc phẳng pCarCreate (boolean) riêng, xem khối 🚗 6. Đăng Ký Xe trong
  // systemSection.html.
  // LÀM GỌN TIẾP ("Việc D" mở rộng): bỏ luôn cột pCarView ("Xem") — xem chú thích đầy đủ tại khối đó.
  { tbody: 'pCarDeptTableBody', cols: ['pCarDownload'] },
  // LÀM GỌN TIẾP (10/2026, "6-module"): bỏ luôn cột pOfficeCreate ("Tạo mới") khỏi bảng phòng ban — đã
  // chuyển thành 1 công tắc phẳng pOfficeCreate (boolean) riêng, xem khối 🏢 7. Văn Phòng trong
  // systemSection.html.
  // LÀM GỌN TIẾP ("Việc D" mở rộng): bỏ luôn cột pOfficeView ("Xem") — xem chú thích đầy đủ tại khối đó.
  { tbody: 'pOfficeDeptTableBody', cols: ['pOfficeDownload'] },
];

// Khối/Ban (10/2026) — tra Khối/Ban đầu tiên (nếu có) chứa Phòng Ban này, dùng để gắn data-dept-group
// lên từng dòng bảng checkbox Phân Quyền, phục vụ bộ lọc chung filterPermDeptTablesByKhoiBan() ngay dưới.
function deptGroupIdOf(deptName) {
  const g = (DB.deptGroups || []).find(x => (x.depts || []).includes(deptName));
  return g ? g.id : '';
}

function renderDeptCheckboxes() {
  PERM_DEPT_TABLES.forEach(t => {
    const el = document.getElementById(t.tbody);
    if (!el) return;
    el.innerHTML = DB.depts.map((d, idx) => `
      <tr class="border-b border-gray-100 last:border-0" data-dept-group="${deptGroupIdOf(d)}">
        <td class="py-1 pr-2 text-gray-700 whitespace-nowrap">${escapeHtml(d)}</td>
        ${t.cols.map(prefix => `<td class="text-center px-1"><input type="checkbox" id="${prefix}Dept_${idx}" data-scope-group="${prefix}" value="${escapeHtml(d)}"></td>`).join('')}
      </tr>
    `).join('');
  });
  // operationOrderReceiptManage — KHÔNG nằm trong `PERM_DEPT_TABLES` ở trên (cần chèn thêm mục 'HO' đặc biệt,
  // xem renderOperationOrderReceiptScopeCheckboxes()) nhưng vẫn phải tự render lại mỗi lần renderDeptCheckboxes()
  // chạy (DB.depts đổi thì danh sách siêu thị/phòng ban ở đây cũng phải đổi theo) — gọi kèm luôn tại đây
  // thay vì rải thêm lời gọi riêng ở từng nơi renderDeptCheckboxes() đang được gọi.
  renderOperationOrderReceiptScopeCheckboxes();
  // checklistExecuteScope (Checklist Đánh Giá Siêu Thị, 11/2026 LÀM GỌN) — cùng lý do gọi kèm tại đây,
  // nguồn là DB.stores (siêu thị), KHÔNG phải DB.depts, và KHÔNG có mục 'HO' đặc biệt.
  renderChecklistExecuteScopeCheckboxes();
  // shelfReportView (Kiểm Soát Hàng Hóa > Xem Báo Cáo, 12/2026) — cùng lý do gọi kèm tại đây, nguồn là
  // DB.stores (siêu thị).
  renderShelfReportViewScopeCheckboxes();
  // kiemKeConfirmDo (📋 Kiểm Kê > Tab 6 Xác Nhận Toàn Bộ Đợt, 12/2026) — cùng lý do gọi kèm tại đây.
  renderKiemKeConfirmDoScopeCheckboxes();
  // vppRegisterOtherDept (🖇️ Văn Phòng Phẩm > "Đăng Ký Hộ", 12/2026) — cùng lý do gọi kèm tại đây,
  // nguồn là DB.depts (phòng ban khối văn phòng, KHÔNG gồm siêu thị — khác các quyền trên dùng DB.stores).
  renderVppRegisterOtherDeptScopeCheckboxes();
  // kiemKeShelfLockManage (📋 Kiểm Kê > Tab 5 riêng Khoá/Mở Khoá Quầy Kệ, 12/2026) + kiemKePeriodCloseManage
  // (📋 Kiểm Kê > Tab 1 Đóng Kỳ, MỚI 12/2026, TÁCH RIÊNG khỏi Mở Lại — quyền đó là checkbox phẳng ở
  // systemSection.html, không cần hàm render multi-select riêng) — cùng lý do gọi kèm tại đây.
  renderKiemKeShelfLockScopeCheckboxes();
  renderKiemKePeriodCloseScopeCheckboxes();
  // Khối/Ban → lọc bảng checkbox Phòng Ban (10/2026) — nạp lại danh sách Khối/Ban cho ô lọc dùng CHUNG
  // cho cả 6 bảng PERM_DEPT_TABLES rồi áp lại đúng bộ lọc đang chọn (nếu có) lên các dòng vừa render lại
  // ở trên (giữ nguyên trạng thái ẩn/hiện qua mỗi lần renderDeptCheckboxes() chạy lại).
  populatePermDeptKhoiBanFilterOptions();
  filterPermDeptTablesByKhoiBan();
}

// LỖI ĐÃ VÁ (phát hiện qua rà soát CSP 9/2026, mức Thấp — UX, không phải CSP): thêm/xoá/đổi tên Khối/Ban
// hoặc gán lại Phòng Ban con (renderDeptGroupList()) trước đây KHÔNG cập nhật lại ngay ô lọc
// #permDeptKhoiBanFilter lẫn thuộc tính data-dept-group của từng dòng Phòng Ban trong bảng Phân Quyền —
// cả 2 đều CHỈ được nạp 1 LẦN DUY NHẤT lúc setSystemSubTab('ADMIN') gọi renderDeptCheckboxes() ngay lúc
// vào tab, nên đứng nguyên tab "⚙️ Quản Trị" thao tác Khối/Ban xong thì ô lọc/bảng vẫn thấy dữ liệu CŨ,
// phải rời tab rồi vào lại mới thấy đúng. Hàm RIÊNG này chỉ cập nhật lại đúng phần bị ảnh hưởng (options
// của ô lọc + thuộc tính data-dept-group trên từng <tr> đã có sẵn) — KHÔNG gọi lại renderDeptCheckboxes()
// (hàm đó dựng lại TOÀN BỘ <tr> từ đầu, sẽ xoá mất trạng thái tick checkbox đang dở của form Sửa Người
// Dùng nếu đang mở), nên an toàn gọi lại bất cứ lúc nào ngay sau khi Khối/Ban đổi.
function refreshPermDeptGroupFilterAfterKhoiBanChange() {
  populatePermDeptKhoiBanFilterOptions();
  PERM_DEPT_TABLES.forEach(t => {
    const el = document.getElementById(t.tbody);
    if (!el) return;
    el.querySelectorAll('tr').forEach(tr => {
      const cb = tr.querySelector('input[type="checkbox"]');
      if (!cb) return;
      tr.setAttribute('data-dept-group', deptGroupIdOf(cb.value));
    });
  });
  filterPermDeptTablesByKhoiBan();
}

function populatePermDeptKhoiBanFilterOptions() {
  const sel = document.getElementById('permDeptKhoiBanFilter');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">— Tất cả Khối/Ban —</option>' +
    (DB.deptGroups || []).map(g => `<option value="${g.id}">${escapeHtml(g.name)}</option>`).join('');
  if ((DB.deptGroups || []).some(g => String(g.id) === current)) sel.value = current;
}

// Lọc CẢ 6 bảng checkbox Phòng Ban (PERM_DEPT_TABLES) theo Khối/Ban đang chọn — CHỈ ẩn/hiện dòng bằng
// CSS (KHÔNG render lại <tbody>), nên KHÔNG ảnh hưởng trạng thái tick sẵn của checkbox (giữ đúng nguyên
// tắc scopeFromForm()/setGroupCheckboxes() đọc/ghi theo id `${prefix}Dept_${idx}` cố định — xem core.js/
// module-admin-permtree.js). Để trống bộ lọc = hiện lại toàn bộ, khớp hành vi cũ (không đổi gì).
function filterPermDeptTablesByKhoiBan() {
  const sel = document.getElementById('permDeptKhoiBanFilter');
  const khoiId = sel ? sel.value : '';
  PERM_DEPT_TABLES.forEach(t => {
    const el = document.getElementById(t.tbody);
    if (!el) return;
    el.querySelectorAll('tr').forEach(tr => {
      const rowGroup = tr.getAttribute('data-dept-group') || '';
      tr.classList.toggle('hidden', !!khoiId && rowGroup !== khoiId);
    });
  });
}

function toggleScopeGroup(allCheckId, deptCheckPrefix) {
  const isAll = document.getElementById(allCheckId).checked;
  DB.depts.forEach((_, idx) => {
    const cb = document.getElementById(`${deptCheckPrefix}_${idx}`);
    if (cb) cb.disabled = isAll;
  });
}

// "🧾 Duyệt Nhập/Hủy Đơn Hàng" — quyền RIÊNG, TÁCH thành 2 quyền độc lập từ đợt "Tách quyền Duyệt
// Nhập/Hủy Đơn Hàng HO/Siêu Thị" (10/2026): "HO" giờ là 1 checkbox đơn (pOperationOrderReceiptHO, xem
// systemSection.html) KHÔNG còn render động ở đây — hàm này giờ CHỈ liệt kê DB.stores (siêu thị) cho
// quyền operationOrderReceiptManageStore, không chèn mục 'HO' đặc biệt nữa.
// BUG THẬT đã sửa (rà soát theo yêu cầu người dùng 9/2026): trước đây đọc nhầm DB.depts (danh mục
// Phòng/Ban khối văn phòng) thay vì DB.stores (danh mục Siêu Thị thật) — đơn "Đặt Hàng Tại Siêu Thị" luôn
// gắn `dept` = TÊN SIÊU THỊ (xem forceOwnDept ở lib/createValidation.js), nên tick chọn tên phòng ban ở
// đây KHÔNG BAO GIỜ khớp được với đơn hàng thật — quyền giới hạn theo từng siêu thị coi như luôn vô hiệu.
//
// ĐỔI SANG WIDGET TÌM-KIẾM-GÕ-CHỌN (10/2026, rà soát tiếp theo): lưới checkbox 2-3 cột cũ khiến tên siêu
// thị dài bị "truncate" mất chữ, không nhìn/tìm được siêu thị cần chọn khi danh sách dài (phản hồi người
// dùng) — thay bằng renderMultiSelectDropdown()/getMultiSelectValues() (core.js, khuôn chip + tìm kiếm đã
// dùng cho itPriceStoreScopeStoresMultiSelect/Áp Dụng Nhanh...). Mirror ĐÚNG renderChecklistAuditScopeCheckboxes()
// (cũng dùng DB.stores) ngay bên dưới. Container giữ NGUYÊN id cũ (pOperationOrderReceiptDeptContainer) để
// computePermTreeNodeCount()/module-admin-permtree.js tra đúng theo quy ước "<ALL checkbox id không có
// 'All'>DeptContainer" sẵn có, không cần đổi gì thêm ở đó ngoài cách đọc _gmsSelected thay vì checkbox.
function renderOperationOrderReceiptScopeCheckboxes() {
  renderMultiSelectDropdown('pOperationOrderReceiptDeptContainer', DB.stores || [], [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi...',
    emptyText: 'Chưa chọn siêu thị nào (tick "ALL" nếu áp dụng mọi siêu thị).'
  });
}
function toggleOperationOrderReceiptScopeGroup() {
  const isAll = document.getElementById('pOperationOrderReceiptAll').checked;
  document.getElementById('pOperationOrderReceiptDeptContainer')?.classList.toggle('opacity-40', isAll);
  document.getElementById('pOperationOrderReceiptDeptContainer')?.classList.toggle('pointer-events-none', isAll);
}
// Render lại widget với đúng danh sách siêu thị ĐÃ CHỌN từ dữ liệu quyền đã lưu (gọi SAU
// renderOperationOrderReceiptScopeCheckboxes() rỗng ở renderDeptCheckboxes(), xem populatePermsForm()) —
// tên hàm giữ nguyên "setXxxCheckboxes" dù giờ không còn checkbox nào, tránh phải sửa lại mọi nơi gọi.
function setOperationOrderReceiptScopeCheckboxes(scopeKeyList) {
  renderMultiSelectDropdown('pOperationOrderReceiptDeptContainer', DB.stores || [], Array.isArray(scopeKeyList) ? scopeKeyList : [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi...',
    emptyText: 'Chưa chọn siêu thị nào (tick "ALL" nếu áp dụng mọi siêu thị).',
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Thấp): trước đây không truyền resolveMissingLabel —
    // nếu siêu thị đã XOÁ hẳn (không phải đổi tên, đổi tên đã cascade đúng qua renameDeptInUserPerms())
    // khỏi danh mục nhưng vẫn còn trong quyền đã cấp, chip hiện thẳng tên cũ không có dấu hiệu cảnh báo
    // "không còn tồn tại" như các nơi khác trong hệ thống đã làm (VD badge tài khoản bị khoá).
    resolveMissingLabel: (v) => `⛔ ${v} (đã xoá khỏi danh mục)`
  });
}

// checklistExecuteScope (Checklist Đánh Giá Siêu Thị — 11/2026 LÀM GỌN: THAY HẲN checklistAuditScope cũ,
// phạm vi siêu thị CHỈ còn dùng cho "Checklist Thường" (checklistExecute) của người KHÔNG có siêu thị
// gắn sẵn — xem lib/checklist.js::getChecklistExecuteScope()/resolveStoreCodeForSubmission(). Quyền
// ATVSTP (checklistAtvstpExecute/checklistAtvstpReportView) giờ PHẲNG, không còn scope theo siêu thị —
// đã bỏ hẳn renderChecklistAuditScopeCheckboxes() cũ. Mirror ĐÚNG khuôn
// renderOperationOrderReceiptScopeCheckboxes() ở trên, nguồn DB.stores.
function renderChecklistExecuteScopeCheckboxes() {
  renderMultiSelectDropdown('pChecklistExecuteScopeDeptContainer', DB.stores || [], [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi thực hiện...',
    emptyText: 'Chưa chọn siêu thị nào (tick "ALL" nếu thực hiện được mọi siêu thị).',
    chipClass: 'bg-rose-100 text-rose-700', hoverClass: 'hover:bg-rose-50'
  });
}
function toggleChecklistExecuteScopeGroup() {
  const isAll = document.getElementById('pChecklistExecuteScopeAll').checked;
  document.getElementById('pChecklistExecuteScopeDeptContainer')?.classList.toggle('opacity-40', isAll);
  document.getElementById('pChecklistExecuteScopeDeptContainer')?.classList.toggle('pointer-events-none', isAll);
}
function setChecklistExecuteScopeCheckboxes(scopeKeyList) {
  renderMultiSelectDropdown('pChecklistExecuteScopeDeptContainer', DB.stores || [], Array.isArray(scopeKeyList) ? scopeKeyList : [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi thực hiện...',
    emptyText: 'Chưa chọn siêu thị nào (tick "ALL" nếu thực hiện được mọi siêu thị).',
    chipClass: 'bg-rose-100 text-rose-700', hoverClass: 'hover:bg-rose-50',
    // Xem chú thích đầy đủ ở setOperationOrderReceiptScopeCheckboxes() (đợt rà soát chuyên sâu 9/2026, mức Thấp).
    resolveMissingLabel: (v) => `⛔ ${v} (đã xoá khỏi danh mục)`
  });
}

// shelfReportView {all, depts[]} (12/2026) — "📋 Kiểm Soát Hàng Hóa > Xem Báo Cáo", mirror ĐÚNG 3 hàm
// renderOperationOrderReceiptScopeCheckboxes()/toggleOperationOrderReceiptScopeGroup()/
// setOperationOrderReceiptScopeCheckboxes() ở trên — cho phép NHIỀU Quản lý vùng ĐỘC LẬP, mỗi người 1
// danh sách siêu thị riêng (không giới hạn còn lại "tất cả hoặc chỉ 1 siêu thị" của field
// shelfReportViewAll boolean cũ). Đọc/ghi qua collectPermsFromForm()/populatePermsForm()
// (module-admin-permtree.js) bằng scopeFromMultiSelectDropdown('pShelfReportViewAll', 'pShelfReportViewDeptContainer').
function renderShelfReportViewScopeCheckboxes() {
  renderMultiSelectDropdown('pShelfReportViewDeptContainer', DB.stores || [], [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi xem báo cáo...',
    emptyText: 'Chưa chọn siêu thị nào (tick "Tất Cả Siêu Thị" nếu xem được mọi siêu thị).'
  });
}
function toggleShelfReportViewScopeGroup() {
  const isAll = document.getElementById('pShelfReportViewAll').checked;
  document.getElementById('pShelfReportViewDeptContainer')?.classList.toggle('opacity-40', isAll);
  document.getElementById('pShelfReportViewDeptContainer')?.classList.toggle('pointer-events-none', isAll);
}
function setShelfReportViewScopeCheckboxes(scopeKeyList) {
  renderMultiSelectDropdown('pShelfReportViewDeptContainer', DB.stores || [], Array.isArray(scopeKeyList) ? scopeKeyList : [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi xem báo cáo...',
    emptyText: 'Chưa chọn siêu thị nào (tick "Tất Cả Siêu Thị" nếu xem được mọi siêu thị).',
    resolveMissingLabel: (v) => `⛔ ${v} (đã xoá khỏi danh mục)`
  });
}

// kiemKeConfirmDo {all, depts[]} (📋 Kiểm Kê > Tab 6 — Xác Nhận Toàn Bộ Đợt, 12/2026, theo yêu cầu người
// dùng "cho phép bộ phận IT xác nhận trên siêu thị nào thôi thì đỡ bị nhầm") — CÙNG khuôn
// renderShelfReportViewScopeCheckboxes()/toggleShelfReportViewScopeGroup()/setShelfReportViewScopeCheckboxes()
// ngay trên, nguồn DB.stores.
function renderKiemKeConfirmDoScopeCheckboxes() {
  renderMultiSelectDropdown('pKiemKeConfirmDoDeptContainer', DB.stores || [], [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi Xác Nhận Toàn Bộ Đợt...',
    emptyText: 'Chưa chọn siêu thị nào (tick "Tất Cả Siêu Thị" nếu xác nhận được mọi siêu thị).'
  });
}
function toggleKiemKeConfirmDoScopeGroup() {
  const isAll = document.getElementById('pKiemKeConfirmDoAll')?.checked;
  document.getElementById('pKiemKeConfirmDoDeptContainer')?.classList.toggle('opacity-40', isAll);
  document.getElementById('pKiemKeConfirmDoDeptContainer')?.classList.toggle('pointer-events-none', isAll);
}
function setKiemKeConfirmDoScopeCheckboxes(scopeKeyList) {
  renderMultiSelectDropdown('pKiemKeConfirmDoDeptContainer', DB.stores || [], Array.isArray(scopeKeyList) ? scopeKeyList : [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi Xác Nhận Toàn Bộ Đợt...',
    emptyText: 'Chưa chọn siêu thị nào (tick "Tất Cả Siêu Thị" nếu xác nhận được mọi siêu thị).',
    resolveMissingLabel: (v) => `⛔ ${v} (đã xoá khỏi danh mục)`
  });
}

// vppRegisterOtherDept {all, depts[]} (🖇️ Văn Phòng Phẩm > "Đăng Ký Hộ", 12/2026, theo yêu cầu người
// dùng: "tôi muốn đăng ký hộ phòng ban khác thì tôi xử lý ntn") — CÙNG khuôn
// renderKiemKeConfirmDoScopeCheckboxes() ngay trên, nhưng nguồn DB.depts (phòng ban khối văn phòng,
// KHÔNG phải siêu thị — người dùng xác nhận chỉ cần Phòng Ban khi được hỏi, xem lib/createValidation.js
// vppRegistrations).
function renderVppRegisterOtherDeptScopeCheckboxes() {
  renderMultiSelectDropdown('pVppRegisterOtherDeptDeptContainer', DB.depts || [], [], {
    placeholder: '🔍 Tìm phòng ban để thêm vào phạm vi Đăng Ký Hộ...',
    emptyText: 'Chưa chọn phòng ban nào (tick "Tất Cả Phòng Ban" nếu đăng ký hộ được mọi phòng).'
  });
}
function toggleVppRegisterOtherDeptScopeGroup() {
  const isAll = document.getElementById('pVppRegisterOtherDeptAll')?.checked;
  document.getElementById('pVppRegisterOtherDeptDeptContainer')?.classList.toggle('opacity-40', isAll);
  document.getElementById('pVppRegisterOtherDeptDeptContainer')?.classList.toggle('pointer-events-none', isAll);
}
function setVppRegisterOtherDeptScopeCheckboxes(scopeKeyList) {
  renderMultiSelectDropdown('pVppRegisterOtherDeptDeptContainer', DB.depts || [], Array.isArray(scopeKeyList) ? scopeKeyList : [], {
    placeholder: '🔍 Tìm phòng ban để thêm vào phạm vi Đăng Ký Hộ...',
    emptyText: 'Chưa chọn phòng ban nào (tick "Tất Cả Phòng Ban" nếu đăng ký hộ được mọi phòng).',
    resolveMissingLabel: (v) => `⛔ ${v} (đã xoá khỏi danh mục)`
  });
}

// kiemKeShelfLockManage {all, depts[]} (📋 Kiểm Kê > Tab 5 riêng — Khoá/Mở Khoá Quầy Kệ, 12/2026, theo
// yêu cầu người dùng "cho IT chỉ khóa mở ở một siêu thị của họ thôi") — CÙNG khuôn kiemKeConfirmDo ở trên.
function renderKiemKeShelfLockScopeCheckboxes() {
  renderMultiSelectDropdown('pKiemKeShelfLockManageDeptContainer', DB.stores || [], [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi Khoá/Mở Khoá Quầy Kệ...',
    emptyText: 'Chưa chọn siêu thị nào (tick "Tất Cả Siêu Thị" nếu khoá/mở khoá được mọi siêu thị).'
  });
}
function toggleKiemKeShelfLockScopeGroup() {
  const isAll = document.getElementById('pKiemKeShelfLockManageAll')?.checked;
  document.getElementById('pKiemKeShelfLockManageDeptContainer')?.classList.toggle('opacity-40', isAll);
  document.getElementById('pKiemKeShelfLockManageDeptContainer')?.classList.toggle('pointer-events-none', isAll);
}
function setKiemKeShelfLockScopeCheckboxes(scopeKeyList) {
  renderMultiSelectDropdown('pKiemKeShelfLockManageDeptContainer', DB.stores || [], Array.isArray(scopeKeyList) ? scopeKeyList : [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi Khoá/Mở Khoá Quầy Kệ...',
    emptyText: 'Chưa chọn siêu thị nào (tick "Tất Cả Siêu Thị" nếu khoá/mở khoá được mọi siêu thị).',
    resolveMissingLabel: (v) => `⛔ ${v} (đã xoá khỏi danh mục)`
  });
}

// kiemKePeriodCloseManage {all, depts[]} (📋 Kiểm Kê > Tab 1 — Đóng Kỳ theo siêu thị, MỚI 12/2026, theo
// yêu cầu người dùng "đóng kỳ tôi chỉ cho phép phân cho người đóng kỳ thôi" — TÁCH RIÊNG khỏi Mở Lại, xem
// chú thích đầy đủ ở systemSection.html) — CÙNG khuôn kiemKeConfirmDo ở trên. Quyền HOÀN TOÀN MỚI (không
// có dữ liệu cũ cần tương thích ngược). Mở Lại Kỳ (kiemKePeriodReopenManage) là checkbox PHẲNG đơn giản ở
// systemSection.html, không cần hàm render/toggle/set riêng (không có ô chọn siêu thị).
function renderKiemKePeriodCloseScopeCheckboxes() {
  renderMultiSelectDropdown('pKiemKePeriodCloseDeptContainer', DB.stores || [], [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi Đóng Kỳ...',
    emptyText: 'Chưa chọn siêu thị nào (tick "Tất Cả Siêu Thị" nếu đóng kỳ được mọi siêu thị).'
  });
}
function toggleKiemKePeriodCloseScopeGroup() {
  const isAll = document.getElementById('pKiemKePeriodCloseAll')?.checked;
  document.getElementById('pKiemKePeriodCloseDeptContainer')?.classList.toggle('opacity-40', isAll);
  document.getElementById('pKiemKePeriodCloseDeptContainer')?.classList.toggle('pointer-events-none', isAll);
}
function setKiemKePeriodCloseScopeCheckboxes(scopeKeyList) {
  renderMultiSelectDropdown('pKiemKePeriodCloseDeptContainer', DB.stores || [], Array.isArray(scopeKeyList) ? scopeKeyList : [], {
    placeholder: '🔍 Tìm siêu thị để thêm vào phạm vi Đóng Kỳ...',
    emptyText: 'Chưa chọn siêu thị nào (tick "Tất Cả Siêu Thị" nếu đóng kỳ được mọi siêu thị).',
    resolveMissingLabel: (v) => `⛔ ${v} (đã xoá khỏi danh mục)`
  });
}

// scopeFromForm() — CHUYỂN sang public/js/core.js (file luôn nạp EAGER) — xem chú thích ở đó.

