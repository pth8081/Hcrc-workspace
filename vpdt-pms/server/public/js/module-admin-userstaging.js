// ==========================================
// DANH SÁCH NGƯỜI DÙNG MỚI CHỜ LƯU — cho phép admin điền form nhiều lần, mỗi lần bấm "+ Thêm Vào
// Danh Sách" để xếp vào hàng chờ (KHÔNG gọi server), rồi bấm "Lưu Tất Cả Danh Sách" 1 lần duy nhất để
// gửi tất cả lên server cùng lúc — tiện khi cần tạo nhiều tài khoản cùng lúc (vd. nhân viên mới hàng
// loạt) thay vì phải chờ round-trip lưu từng người một.
// ==========================================

// _hrLinkedUsernamesCache (11/2026, theo yêu cầu người dùng — "kiêm nhiệm phải xuất phát từ Nhân Sự,
// không tự nhập ở đây nữa") — Set|null (null = chưa tải). Tải CỰC NHẹ (chỉ username, xem GET
// /api/hr-profile/linked-usernames) 1 LẦN/phiên, dùng để biết tài khoản đang sửa có liên kết hồ sơ Nhân
// Sự hay không — nếu CÓ, khoá ô "Vị Trí Kiêm Nhiệm" (nguồn nay là Chi tiết hồ sơ → 🏷️ Vị Trí Kiêm Nhiệm,
// tự đồng bộ 1 chiều sang đây, xem PATCH /api/hr-profile/by-code ở routes/employeeProfile.js). Tài khoản
// CHƯA liên kết hồ sơ nào (VD tài khoản kỹ thuật/admin hệ thống) vẫn gõ tay được như trước — không có hồ
// sơ nào để lấy nguồn. fetch lỗi (mất mạng...) -> coi như "chưa liên kết" (an toàn, giữ hành vi gõ tay
// cũ thay vì khoá nhầm khi không chắc chắn).
let _hrLinkedUsernamesCache = null;
async function ensureHrLinkedUsernamesLoaded() {
  if (_hrLinkedUsernamesCache) return _hrLinkedUsernamesCache;
  try {
    const res = await fetch('/api/hr-profile/linked-usernames');
    const data = res.ok ? await res.json() : { usernames: [] };
    _hrLinkedUsernamesCache = new Set(data.usernames || []);
  } catch (err) {
    _hrLinkedUsernamesCache = new Set();
  }
  return _hrLinkedUsernamesCache;
}

// Bọc an toàn TOÀN BỘ việc dựng ô "Vị Trí Kiêm Nhiệm" — wfPositionPairPickerItems()/encodeWfPositionPair()
// (module-admin-specialperm.js, cụm nạp lười "admin-specialperm") bình thường LUÔN sẵn sàng vì
// switchTab('system') nạp cụm này ngay khi vào Hệ Thống (xem MODULE_LOAD_GROUPS.hethong-tabs.deps ở
// core.js), nhưng bọc try/catch quanh CẢ hàm (không chỉ riêng wfPositionPairPickerItems()) để NẾU vì bất
// kỳ lý do gì (trang bị cache cũ/JS lỗi ở module khác cùng cụm...) các hàm này chưa sẵn sàng, admin thấy
// rõ dòng chữ báo lỗi NGAY TRONG ô thay vì 1 ô trống khó hiểu không biết đang lỗi gì — xem phản hồi thực
// tế từ người dùng: ô hiện trống trơn, không chọn được vị trí nào.
// locked (11/2026) — TRUE khi tài khoản đã liên kết hồ sơ Nhân Sự: vẫn gọi renderMultiSelectDropdown()
// BÌNH THƯỜNG (giữ đúng _gmsSelected nội bộ của widget = existingPositions hiện có, để lượt Lưu Người
// Dùng sau đó KHÔNG vô tình xoá trắng secondaryPositions — xem getMultiSelectValues() ở core.js đọc
// thẳng _gmsSelected, không quét DOM) — chỉ KHOÁ TƯƠNG TÁC bằng CSS (pointer-events-none + làm mờ) +
// thêm ghi chú trỏ về Hồ Sơ Nhân Sự, không xoá/thay đổi cấu trúc DOM nội bộ của widget dùng chung.
// username (11/2026, quyền riêng "hrSecondaryPositionManage") — THAM SỐ MỚI, chỉ có giá trị thật ở
// đường sửa tài khoản ĐÃ TỒN TẠI (editUser()-tương đương, có user.username thật) — 2 nơi gọi còn lại
// (hàng chờ staging CHƯA lưu + reset form tạo mới) không có tài khoản thật nên bỏ trống tham số này,
// khối "Gán Nhanh" dưới đây tự ẩn vì không đủ điều kiện (thiếu username). Khi CÓ username + locked=true
// + currentUser có quyền hrSecondaryPositionManage → hiện khối "🔀 Kiêm Nhiệm Phê Duyệt Quy Trình — Gán
// Nhanh" ngay dưới ô
// chính (đã bị khoá tương tác) để admin KHÔNG có quyền Hồ Sơ Nhân Sự vẫn tự gán được, qua route riêng
// (xem renderSecondaryPositionQuickEditor() ngay dưới).
function renderSecondaryPositionsWidget(existingPositions, locked, username) {
  try {
    const items = wfPositionPairPickerItems();
    const initialSelected = (existingPositions || []).map(encodeWfPositionPair);
    renderMultiSelectDropdown('uSecondaryPositionsMultiSelect', items, initialSelected, {
      placeholder: '🔍 Tìm "Chức danh — Phòng ban" để thêm...',
      emptyText: 'Chưa gán Vị Trí Kiêm Nhiệm nào.'
    });
  } catch (err) {
    console.error('renderSecondaryPositionsWidget() lỗi:', err);
    renderMultiSelectDropdown('uSecondaryPositionsMultiSelect', [], [], {
      placeholder: '🔍 Tìm "Chức danh — Phòng ban" để thêm...',
      emptyText: '⛔ Không tải được danh mục vị trí — tải lại trang (F5) rồi thử lại.'
    });
  }
  const container = document.getElementById('uSecondaryPositionsMultiSelect');
  document.getElementById('uSecondaryPositionsLockedNote')?.remove();
  if (!container) return;
  container.classList.toggle('opacity-60', !!locked);
  container.classList.toggle('pointer-events-none', !!locked);
  if (locked) {
    container.insertAdjacentHTML('beforebegin', '<p id="uSecondaryPositionsLockedNote" class="text-[10.5px] text-amber-700 mb-1">🔒 Tài khoản đã liên kết Hồ Sơ Nhân Sự — sửa Vị Trí Kiêm Nhiệm tại Chi tiết hồ sơ (🏷️ Vị Trí Kiêm Nhiệm), không sửa được ở đây nữa.</p>');
  }
  const quickEditBlock = document.getElementById('uSecondaryPositionManageBlock');
  if (quickEditBlock) {
    const canQuickEdit = !!(locked && username && currentUser?.perms?.hrSecondaryPositionManage);
    quickEditBlock.classList.toggle('hidden', !canQuickEdit);
    if (canQuickEdit) renderSecondaryPositionQuickEditor(username);
  }
}

// renderSecondaryPositionQuickEditor()/saveSecondaryPositionQuickEdit() (11/2026, quyền riêng
// "hrSecondaryPositionManage") — gọi GET/POST /api/hr-profile/secondary-position* (routes/
// employeeProfile.js). ĐÃ ĐỔI THIẾT KẾ (xác nhận lại với người dùng, 11/2026 — "sửa ở đây không update
// ngược lại Hồ Sơ Nhân Sự, để HR không thấy/không hoang mang"): 2 route này đọc/ghi THẲNG
// user.secondaryPositions[], KHÔNG đụng tới hồ sơ Nhân Sự ở bất kỳ bước nào — vì vậy KHÔNG đòi hồ sơ
// Nhân Sự phải tồn tại/liên kết (bỏ hẳn nhánh "chưa liên kết hồ sơ" của bản trước). "current" trả về từ
// GET luôn là TOÀN BỘ vị trí kiêm nhiệm ĐANG thực sự hiệu lực của tài khoản (dù gán kiểu CŨ gõ tay hay
// do HR đồng bộ xuống).
//
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng — "ô này chỉ tìm được vị trí CÓ THẬT trong Cơ Cấu Tổ Chức,
// trong khi ô 'Vị Trí Kiêm Nhiệm (tuỳ chọn)' ở TRÊN lại tìm được chức danh HO/Siêu Thị đã tạo ở phân
// quyền mà không cần có node — không nhất quán, không gán được 1 vị trí vẫn đang dùng cho quy trình
// nhưng chưa/không còn đặt thành node trong Cơ Cấu Tổ Chức, VD 'Thẩm định ultrafresh'"): TRƯỚC ĐÂY nguồn
// chọn + giá trị gửi lên server đều dựa trên `positionKey` (node POSITION thật) — nay đổi sang CÙNG
// khuôn `encodeWfPositionPair()`/`decodeWfPositionPair()`/`wfPositionPairLabel()` (module-admin-
// specialperm.js) mà ô "Vị Trí Kiêm Nhiệm (tuỳ chọn)" chính đã dùng từ trước — value mã hoá {jobTitle,
// dept}, KHÔNG còn positionKey. Hết khái niệm legacyUnresolved (không còn gì "không khớp node" nữa, vì
// không còn đối chiếu node) — mọi vị trí kiêm nhiệm hiện có (dù gán qua Cơ Cấu Tổ Chức, Vị Trí Tham Gia
// Quy Trình, hay gõ tay kiểu cũ) đều hiện chọn lại được như nhau.
async function renderSecondaryPositionQuickEditor(username) {
  const pickerEl = document.getElementById('uSecondaryPositionManagePicker');
  const noteEl = document.getElementById('uSecondaryPositionManageNote');
  const saveBtn = document.getElementById('uSecondaryPositionManageSaveBtn');
  if (saveBtn) saveBtn.classList.add('hidden');
  if (noteEl) noteEl.innerHTML = '';
  if (pickerEl) pickerEl.innerHTML = '<p class="text-[11px] text-gray-400 italic">⏳ Đang tải danh sách vị trí...</p>';
  try {
    const res = await fetch(`/api/hr-profile/secondary-position-options?username=${encodeURIComponent(username)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi tải danh sách vị trí');
    const items = (data.positions || []).map(p => ({ value: encodeWfPositionPair(p), label: wfPositionPairLabel(p) + (data.self ? ` · ${p.grade || 'chưa khai cấp'}${p.level === 'OK' || data.self.above ? '' : ' 🔒'}` : '') }));
    const selected = (data.current || []).map(p => encodeWfPositionPair(p));
    if (pickerEl) pickerEl.innerHTML = '';
    renderMultiSelectDropdown('uSecondaryPositionManagePicker', items, selected, {
      placeholder: '🔍 Tìm "Chức danh — Phòng ban" để gán...',
      emptyText: 'Chưa gán Vị Trí Kiêm Nhiệm nào.',
      chipClass: 'bg-teal-100 text-teal-700',
      hoverClass: 'hover:bg-teal-50'
    });
    if (saveBtn) saveBtn.classList.remove('hidden');
    if (data.self && noteEl) noteEl.innerHTML = secondarySelfNoteHTML(data.self);
  } catch (err) {
    if (pickerEl) pickerEl.innerHTML = `<p class="text-[11px] text-red-600">⛔ ${escapeHtml(err.message)}</p>`;
  }
}

async function saveSecondaryPositionQuickEdit() {
  const username = document.getElementById('uUsername')?.value;
  if (!username) return;
  const secondaryPositions = getMultiSelectValues('uSecondaryPositionManagePicker').map(decodeWfPositionPair).filter(Boolean);
  try {
    const res = await fetch('/api/hr-profile/secondary-positions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, secondaryPositions })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    alert('✅ Đã lưu Vị Trí Kiêm Nhiệm.');
    // LỖI ĐÃ VÁ (12/2026, báo cáo người dùng thật — "lưu Kiêm Nhiệm Phê Duyệt Quy Trình qua Gán Nhanh
    // xong, nếu lỡ bấm thêm 'Lưu Người Dùng & Phân Quyền' thì mất luôn kiêm nhiệm vừa lưu, kể cả khi
    // không cố ý — VD IT vô tình bấm cả 2 nút"): route POST này ghi ĐÚNG xuống server, nhưng ô CHÍNH
    // "uSecondaryPositionsMultiSelect" (bị khoá, chỉ hiển thị) vẫn giữ nguyên _gmsSelected nội bộ từ
    // lúc MỞ FORM (xem getMultiSelectValues() ở core.js đọc thẳng _gmsSelected, không quét DOM) — giá
    // trị CŨ đó lại bị saveUser() (module-admin-submissiongroups.js) gửi đè lên server nếu admin bấm
    // thêm "Lưu Người Dùng & Phân Quyền" ngay sau đó mà KHÔNG tải lại trang, xoá mất thay đổi vừa lưu ở
    // đây. Gọi lại renderSecondaryPositionsWidget() với giá trị MỚI (server vừa xác nhận qua
    // data.secondaryPositions) để đồng bộ lại _gmsSelected của ô chính — vẫn giữ khoá (locked=true, đúng
    // trạng thái hiện tại), chỉ cập nhật GIÁ TRỊ bên trong (hàm này tự gọi lại renderSecondaryPositionQuickEditor()
    // ở cuối, không cần gọi riêng nữa). Đồng bộ luôn DB.users trong bộ nhớ để các chỗ khác đọc trực tiếp
    // (VD badge kiêm nhiệm ở bảng danh sách người dùng) cũng không bị lệch tới lần tải lại trang kế tiếp.
    const freshPositions = data.secondaryPositions || secondaryPositions;
    renderSecondaryPositionsWidget(freshPositions, true, username);
    const u = (DB.users || []).find(x => x.username === username);
    if (u) u.secondaryPositions = freshPositions;
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}
// PHÁT HIỆN theo yêu cầu người dùng (10/2026): "mở thêm TỪNG mục cụ thể" ngoài phạm vi quyền module
// hiện có, cho Nghiệp Vụ (NGHIEP_VU_NAV, module-nghiepvu.js) + Báo Cáo (REPORT_NAV_TREE,
// module-baocaoquantri.js) — 2 cụm này nạp LƯỜI theo tab (xem MODULE_LOAD_GROUPS ở core.js), nên phải tự
// nạp trước khi đọc được 2 hằng số này (người quản trị có thể chưa từng mở tab Nghiệp Vụ/Báo Cáo trong
// phiên làm việc). Không await ở nơi gọi (fire-and-forget) — khớp cách renderSecondaryPositionsWidget()
// tự phục hồi khi lỗi, ô chỉ tạm trống cho tới khi nạp xong rồi tự vẽ lại.
async function renderNVReportExtraKeysWidgets(user) {
  try {
    await loadModuleGroup('nghiepvu');
    const items = (typeof NGHIEP_VU_NAV !== 'undefined')
      ? NGHIEP_VU_NAV.flatMap(g => g.items.map(it => ({ value: it.key, label: `${it.icon} ${it.label}` })))
      : [];
    renderMultiSelectDropdown('uNghiepVuExtraKeysMultiSelect', items, user?.nghiepVuExtraKeys || [], {
      placeholder: '🔍 Tìm mục Nghiệp Vụ để mở thêm...',
      emptyText: 'Chưa mở thêm mục nào.'
    });
  } catch (err) {
    console.error('renderNVReportExtraKeysWidgets() lỗi (Nghiệp Vụ):', err);
  }
  try {
    await loadModuleGroup('baocaoquantri-preview');
    const seen = new Set();
    const items = [];
    (typeof REPORT_NAV_TREE !== 'undefined' ? REPORT_NAV_TREE : []).forEach(n => {
      if (n.key === 'SUMMARY') return;
      (n.children || [n]).forEach(c => { if (!seen.has(c.key)) { seen.add(c.key); items.push({ value: c.key, label: c.label }); } });
    });
    renderMultiSelectDropdown('uReportExtraKeysMultiSelect', items, user?.reportExtraKeys || [], {
      placeholder: '🔍 Tìm tab Báo Cáo để mở thêm...',
      emptyText: 'Chưa mở thêm tab nào.'
    });
  } catch (err) {
    console.error('renderNVReportExtraKeysWidgets() lỗi (Báo Cáo):', err);
  }
}

function addUserToStagingList() {
  const editId = document.getElementById('editUserId').value;
  if (editId) return alert('⛔ Đang sửa 1 người dùng có sẵn — không thể thêm vào danh sách chờ. Bấm "Hủy" trước nếu muốn tạo người dùng mới.');
  const state = readUserFormState();
  if (!state) return;
  if (!confirmEmptyModules(state.perms)) return;
  const newUser = buildNewUserFromState(state);
  if (!newUser) return;
  pendingNewUsers.push(newUser);
  // BUG THẬT đã sửa: hàm này KHÔNG hề báo thành công (khác MỌI thao tác lưu khác trong cùng file —
  // saveUser()/deleteUser()/toggleUserActive()/commitPendingNewUsers() đều alert "✅ ..." sau khi xong)
  // — chỉ âm thầm resetUserForm() (XOÁ TRẮNG toàn bộ form admin vừa điền) rồi cuộn xuống 1 bảng nhỏ bên
  // dưới. Từ góc nhìn admin, bấm "+ Thêm Vào Danh Sách" xong thấy form MÌNH VỪA ĐIỀN biến mất trắng
  // trơn mà KHÔNG có bất kỳ xác nhận nào — đúng cảm giác "bấm không ăn thua gì"/"không thêm được vào
  // danh sách" như người dùng phản ánh, dù thực ra ĐÃ thêm thành công vào pendingNewUsers. Thêm 1 alert
  // xác nhận rõ ràng, nêu tên người vừa thêm + tổng số đang chờ, khớp đúng quy ước UX của mọi nút lưu
  // khác trong màn này.
  alert(`✅ Đã thêm "${newUser.username}" vào danh sách chờ lưu (hiện có ${pendingNewUsers.length} người). Điền tiếp người khác hoặc bấm "Lưu Tất Cả Danh Sách" khi xong.`);
  resetUserForm();
  renderPendingNewUsersList();
  document.getElementById('pendingNewUsersSection').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderPendingNewUsersList() {
  const section = document.getElementById('pendingNewUsersSection');
  const tbody = document.getElementById('pendingNewUsersTableBody');
  const countEl = document.getElementById('pendingNewUsersCount');
  if (!section || !tbody) return;
  section.classList.toggle('hidden', permFormMode !== 'USER' || pendingNewUsers.length === 0);
  if (countEl) countEl.textContent = pendingNewUsers.length;
  tbody.innerHTML = pendingNewUsers.map((u, idx) => {
    const groups = (u.groupIds || []).map(id => DB.permGroups.find(g => g.id === id)).filter(Boolean);
    return `
    <tr class="border-b hover:bg-gray-50">
      <td class="border p-1.5 font-mono">${escapeHtml(u.username)}</td>
      <td class="border p-1.5">${escapeHtml(u.name)}</td>
      <td class="border p-1.5">${escapeHtml(u.dept)}</td>
      <td class="border p-1.5">${groups.length ? groups.map(g => escapeHtml(g.name)).join(', ') : '(quyền riêng)'}</td>
      <td class="border p-1.5 text-center">
        <button type="button" data-op="editPendingNewUser" data-arg0="${idx}" class="text-blue-600 font-bold hover:underline mr-2">Sửa</button>
        <button type="button" data-op="removePendingNewUser" data-arg0="${idx}" class="text-red-600 font-bold hover:underline">Xóa</button>
      </td>
    </tr>`;
  }).join('');
}

function removePendingNewUser(idx) {
  pendingNewUsers.splice(idx, 1);
  renderPendingNewUsersList();
}

// Gỡ 1 người khỏi danh sách chờ và đổ lại thông tin lên form để sửa — bấm "+ Thêm Vào Danh Sách" lại
// để đưa trở lại hàng chờ sau khi sửa xong (giống hệt cách editPermGroup() đổ dữ liệu lên form dùng
// chung populatePermsForm()).
function editPendingNewUser(idx) {
  const u = pendingNewUsers[idx];
  if (!u) return;
  pendingNewUsers.splice(idx, 1);
  renderPendingNewUsersList();

  userPermForm = null; // như editUser()
  toggleUserPermFormMode('USER');
  document.getElementById('editUserId').value = '';
  document.getElementById('uUsername').value = u.username;
  document.getElementById('uPassword').value = u.pass;
  document.getElementById('uFullName').value = u.name;
  document.getElementById('uEmail').value = u.email || '';
  document.getElementById('uPhone').value = u.phone || '';
  const inferredPosType = u.posType || (DB.stores.includes(u.dept) ? 'STORE' : 'HO');
  document.getElementById('uPosType').value = inferredPosType;
  onUserPosTypeChange();
  if (inferredPosType === 'STORE') document.getElementById('uStore').value = u.dept;
  else if (inferredPosType === 'HO') {
    // Khối/Ban → Phòng Ban (10/2026) — giữ đúng Phòng Ban đã lưu dù không (còn) thuộc Khối đang gán.
    populateUserKhoiBanOptions(u.khoiBan || '');
    populateUserDeptOptions(u.khoiBan || '', u.dept || '');
  } else document.getElementById('uDept').value = u.dept;
  document.getElementById('uJobTitle').value = u.jobTitle || '';
  renderSecondaryPositionsWidget(u.secondaryPositions);
  renderNVReportExtraKeysWidgets(u);
  document.getElementById('uIsDriver').checked = !!u.isDriver;
  document.getElementById('uMaxConcurrentSessions').value = u.maxConcurrentSessions || '';
  document.getElementById('uStartDate').value = u.startDate || '';
  renderUPermGroupsChecklist(u.groupIds || []);
  populatePermsForm(u.perms, u.dept);
  rememberUserPermForm(u);
  document.getElementById('uPin').value = u.pin || '';
  // Hàng chờ (chưa lưu lên server) chưa có tài khoản thật nào để tra thiết bị vân tay — ẩn khối này
  // (khớp resetUserForm(), đối lập editUser() vốn hiện lại khi sửa user ĐÃ có tài khoản thật).
  document.getElementById('uWebauthnWrap').classList.add('hidden');
  document.getElementById('uWebauthnListWrap').innerHTML = '';
  document.getElementById('uTotpWrap').classList.add('hidden');
  document.getElementById('uTotpStatusWrap').innerHTML = '';
  document.getElementById('uLoginLockoutWrap').classList.add('hidden');
  document.getElementById('uLoginLockoutStatusWrap').innerHTML = '';
  updatePermGroupNote((u.groupIds || []).length > 0);
  document.getElementById('uUsername').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function commitPendingNewUsers() {
  if (pendingNewUsers.length === 0) return;
  // Kiểm tra lại lần cuối phòng trường hợp có người khác đã tạo trùng username trong lúc mình đang
  // xếp danh sách — server (prepareUsersForSave) vẫn xác minh/hash lại toàn bộ 1 lần nữa khi ghi.
  const dupWithExisting = pendingNewUsers.filter(u => DB.users.some(existing => existing.username === u.username));
  if (dupWithExisting.length) {
    return alert(`⛔ Tên đăng nhập đã tồn tại trong hệ thống: ${dupWithExisting.map(u => u.username).join(', ')} — vui lòng sửa lại trong danh sách trước khi lưu.`);
  }
  if (!confirm(`Lưu ${pendingNewUsers.length} người dùng mới trong danh sách?`)) return;

  // Chờ server xác nhận thật rồi mới báo thành công/xoá danh sách chờ — cùng lỗi đã vá ở saveUser():
  // trước đây gọi syncStorage() KHÔNG await, báo "Đã lưu..." ngay và xoá pendingNewUsers bất kể server
  // có từ chối sau đó (409 xung đột version, hoặc 400 do 1 user trong lô mật khẩu yếu — server từ chối
  // NGUYÊN mảng). Người dùng tưởng đã lưu xong, mất trắng danh sách chờ không phục hồi được.
  const usersSnapshot = JSON.parse(JSON.stringify(DB.users));
  DB.users.push(...pendingNewUsers);
  const saved = await syncStorage('users', { usersBaseline: usersSnapshot });
  if (!saved) {
    DB.users = usersSnapshot;
    return;
  }
  const names = pendingNewUsers.map(u => u.username).join(', ');
  logSystemAction('USER_MGM', 'SAVE_USER_BATCH', `Lưu danh sách ${pendingNewUsers.length} người dùng mới [${names}]`, 'SUCCESS', names);
  alert(`✅ Đã lưu ${pendingNewUsers.length} người dùng mới!`);
  pendingNewUsers = [];
  renderPendingNewUsersList();
  cancelPermFormEdit(); // lưu xong về lại danh sách
  renderUsers();
  renderPermGroupsList();
}

function resetUserForm() {
  userPermForm = null;
  setAdminAccountPermsLocked(false);
  document.getElementById('editUserId').value = '';
  document.getElementById('uUsername').value = '';
  document.getElementById('uPassword').value = '';
  document.getElementById('uFullName').value = '';
  document.getElementById('uEmail').value = '';
  document.getElementById('uPhone').value = '';
  document.getElementById('uPosType').value = 'HO';
  onUserPosTypeChange();
  populateUserKhoiBanOptions('');
  populateUserDeptOptions('', '');
  document.getElementById('uJobTitle').value = '';
  renderSecondaryPositionsWidget([]);
  renderNVReportExtraKeysWidgets(null);
  document.getElementById('uIsDriver').checked = false;
  document.getElementById('uMaxConcurrentSessions').value = '';
  document.getElementById('uStartDate').value = '';
  renderUPermGroupsChecklist([]);
  updatePermGroupNote(false);
  // CẬP NHẬT (11/2026, theo báo lỗi người dùng "tạo nhóm/người dùng mới bị dính quyền cũ"): hàm này
  // TRƯỚC ĐÂY tự liệt kê TAY ~90 dòng `document.getElementById('pXxx').checked = ...` — mỗi lần thêm 1
  // quyền mới phải nhớ thêm dòng vào ĐÚNG đây NGOÀI populatePermsForm()/collectPermsFromForm()
  // (module-admin-permtree.js), dễ quên (đã xảy ra 2 lần: 11 ô Nhân Sự — xem lịch sử ở git blame —
  // rồi lặp lại với Checklist Đánh Giá Siêu Thị/Rebate/các quyền *ReportView thêm sau) — ô nào bị quên
  // thì GIỮ NGUYÊN trạng thái tick của người/nhóm vừa Sửa gần nhất trong CÙNG phiên (checkbox là DOM
  // sống dùng chung cho cả Sửa lẫn Tạo mới, không bị phá huỷ giữa 2 lần mở form), khiến người/nhóm MỚI
  // tạo ra ÂM THẦM thừa hưởng quyền của người/nhóm KHÁC dù admin không hề tick các ô đó cho người mới.
  // Sửa TẬN GỐC: gọi thẳng populatePermsForm() — hàm DUY NHẤT, luôn được cập nhật đủ field mỗi khi
  // thêm quyền mới (bắt buộc theo CLAUDE.md) — với bộ mặc định AN TOÀN defaultNewUserPerms() (toàn bộ
  // false/rỗng). Mọi quyền hiện có VÀ quyền thêm sau này đều tự được đặt lại đúng, không còn phụ thuộc
  // vào 1 danh sách chép tay thứ 2 có thể lạc hậu.
  populatePermsForm(blankFormPerms());
  rememberUserPermForm();
  document.getElementById('uWebauthnWrap').classList.add('hidden');
  document.getElementById('uWebauthnListWrap').innerHTML = '';
  document.getElementById('uTotpWrap').classList.add('hidden');
  document.getElementById('uTotpStatusWrap').innerHTML = '';
  document.getElementById('uLoginLockoutWrap').classList.add('hidden');
  document.getElementById('uLoginLockoutStatusWrap').innerHTML = '';
}

// Tài khoản "admin" mặc định (id=1, xem defaults.js) LUÔN toàn quyền và KHÔNG cho sửa quyền qua form
// — khoá khối cây phân quyền + dropdown Nhóm Phân Quyền (chọn nhóm cũng là 1 cách gián tiếp đổi quyền)
// khi đang sửa đúng tài khoản này. Đây chỉ là lớp UI cho rõ ràng/dễ hiểu — chốt chặn thật sự nằm ở
// server (routes/data.js prepareUsersForSave), nên kể cả bỏ qua lớp này bằng cách nào đó cũng không
// đổi được quyền admin thật sự.
function setAdminAccountPermsLocked(locked) {
  document.getElementById('adminPermsLockedNote')?.classList.toggle('hidden', !locked);
  document.querySelectorAll('#uPermGroupsChecklist input[type=checkbox]').forEach(el => { el.disabled = locked; });
  document.querySelectorAll('#permFieldsContainer input, #permFieldsContainer select').forEach(el => { el.disabled = locked; });
}

// Pattern "thu gọn form nhập" (10/2026) — cùng khuôn openMhVendorForm() (module-muahang.js): form
// #userPermFormWrap chỉ mở khi bấm "+ Thêm Người Dùng Mới" ở đây, hoặc gián tiếp qua editUser()/
// startCreateGroup()/editPermGroup() (module-admin-permgroups.js) khi Sửa 1 người/nhóm có sẵn.
function openCreateUserForm() {
  editingGroupId = null;
  resetUserForm();
  toggleUserPermFormMode('USER');
  showUserPermForm();
  document.getElementById('uUsername').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function editUser(id) {
  const user = DB.users.find(u => u.id === id);
  if (!user) return;

  editingGroupId = null;
  userPermForm = null; // của người sửa trước đó; đặt lại ở rememberUserPermForm() bên dưới
  toggleUserPermFormMode('USER');
  showUserPermForm();

  document.getElementById('editUserId').value = user.id;
  document.getElementById('uUsername').value = user.username;
  document.getElementById('uPassword').value = ''; // server không gửi mật khẩu hiện tại về — để trống = giữ nguyên
  document.getElementById('uFullName').value = user.name;
  document.getElementById('uEmail').value = user.email || '';
  document.getElementById('uPhone').value = user.phone || '';
  // User cũ chưa từng có posType (tạo trước khi có tính năng này): suy luận theo DB.stores hiện có —
  // nếu tên dept của họ đã được admin chuyển/thêm vào Danh Mục Siêu Thị thì coi là Siêu Thị, ngược lại
  // mặc định HO. Không cần chạy migrate dữ liệu hàng loạt cho user cũ.
  const inferredPosType = user.posType || (DB.stores.includes(user.dept) ? 'STORE' : 'HO');
  document.getElementById('uPosType').value = inferredPosType;
  onUserPosTypeChange();
  if (inferredPosType === 'STORE') document.getElementById('uStore').value = user.dept;
  else if (inferredPosType === 'HO') {
    // Khối/Ban → Phòng Ban (10/2026) — giữ đúng Phòng Ban đã lưu dù không (còn) thuộc Khối đang gán.
    populateUserKhoiBanOptions(user.khoiBan || '');
    populateUserDeptOptions(user.khoiBan || '', user.dept || '');
  } else document.getElementById('uDept').value = user.dept;
  document.getElementById('uJobTitle').value = user.jobTitle || '';
  // locked state (11/2026): render ngay KHÔNG khoá (phản hồi tức thời), rồi kiểm tra liên kết hồ sơ Nhân
  // Sự ở background và render lại nếu CÓ liên kết — guard so username tránh khoá NHẦM form đang mở của
  // 1 người khác nếu admin bấm sửa người B trước khi kết quả kiểm tra của người A kịp trả về.
  renderSecondaryPositionsWidget(user.secondaryPositions, false, user.username);
  ensureHrLinkedUsernamesLoaded().then(set => {
    if (document.getElementById('uUsername')?.value === user.username) {
      renderSecondaryPositionsWidget(user.secondaryPositions, set.has(user.username), user.username);
    }
  });
  renderNVReportExtraKeysWidgets(user);
  document.getElementById('uIsDriver').checked = !!user.isDriver;
  document.getElementById('uMaxConcurrentSessions').value = user.maxConcurrentSessions || '';
  document.getElementById('uStartDate').value = user.startDate || '';
  // syncHrFieldsOnEditOpen() (MỚI, 12/2026, theo yêu cầu người dùng — xem chú thích đầy đủ tại định nghĩa
  // hàm, module-admin-submissiongroups.js): mở Sửa 1 tài khoản đã có, tự đối chiếu Email/SĐT/Ngày Vào Làm
  // Việc (3 ô vừa populate ở trên) với Hồ Sơ Nhân Sự/Onboarding — trống thì tự điền luôn, có rồi mà khác
  // thì hỏi trước khi ghi đè. Fire-and-forget (CÙNG khuôn ensureHrLinkedUsernamesLoaded() ngay dưới) —
  // không chặn phần còn lại của editUser() chạy tiếp trong lúc chờ 2 lượt fetch.
  syncHrFieldsOnEditOpen(user);
  // User cũ chưa từng có groupIds (tạo trước khi có tính năng multi-select, chỉ có groupId đơn) — quy
  // đổi tạm sang mảng 1 phần tử để form luôn hiển thị đúng (initDatabase() đã tự động di trú DB.users
  // khi tải dữ liệu, đây chỉ là lớp phòng vệ bổ sung).
  const userGroupIds = user.groupIds || (user.groupId ? [user.groupId] : []);
  renderUPermGroupsChecklist(userGroupIds);

  // Perms của user cũ (nếu chưa từng được di trú vì lý do nào đó) sẽ được quy đổi tạm thời ở đây để
  // form luôn đọc đúng cấu trúc mới — initDatabase() đã tự động lưu lại bản di trú nên trường hợp
  // này thực tế chỉ là lớp phòng vệ bổ sung.
  populatePermsForm(user.perms, user.dept);
  rememberUserPermForm(user);
  setAdminAccountPermsLocked(user.username === 'admin');

  // Chỉ hiện khi SỬA user đã tồn tại (có tài khoản thật để tra thiết bị) — resetUserForm()/
  // editPendingNewUser() (tạo mới/sửa hàng chờ) ẩn lại khối này vì chưa có tài khoản nào cả.
  document.getElementById('uWebauthnWrap').classList.remove('hidden');
  renderAdminWebauthnDeviceList(user.username);

  // "Khoá tạm đăng nhập sai" (khác hẳn "Khoá Tài Khoản") — cùng điều kiện khối vân tay ở trên (chỉ hiện
  // khi SỬA user đã tồn tại, có tài khoản thật để tra trạng thái).
  document.getElementById('uLoginLockoutWrap').classList.remove('hidden');
  renderAdminLoginLockoutStatus(user.username);

  // TOTP chỉ áp dụng cho tài khoản ĐANG có quyền admin (xem lib/totp.js) — khác khối vân tay ở trên,
  // không hiện cho user thường dù cũng là "sửa user đã tồn tại".
  const isTargetAdmin = !!user.perms?.admin;
  document.getElementById('uTotpWrap').classList.toggle('hidden', !isTargetAdmin);
  if (isTargetAdmin) renderAdminTotpStatus(user.username);
  else document.getElementById('uTotpStatusWrap').innerHTML = '';

  // Cuộn tới + chớp sáng khối form — bấm "Sửa" 1 người dùng ở cuối danh sách dài trước đây populate
  // form xong lặng lẽ, không có gì báo cho admin biết thao tác đã có tác dụng nếu form đang ở ngoài
  // màn hình (cùng lý do UX đã áp dụng cho jumpToPermField() ở core.js).
  const formEl = document.getElementById('adminSubPerms');
  if (formEl) {
    formEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    formEl.classList.remove('admin-form-jump-highlight');
    void formEl.offsetWidth; // ép reflow để restart animation nếu bấm "Sửa" liên tiếp nhiều người khác nhau
    formEl.classList.add('admin-form-jump-highlight');
  }
}

async function deleteUser(id) {
  const u = DB.users.find(item => item.id === id);
  if (!u) return;
  // Cảnh báo NGAY khi thao tác này sẽ xoá đi tài khoản admin CUỐI CÙNG — trước đây chỉ biết được điều
  // này khi server từ chối (400 "...không còn tài khoản nào có quyền Quản Trị Viên") SAU khi đã bấm xác
  // nhận xoá, thông báo lỗi đó chung chung không nói rõ nguyên nhân là do đây là admin cuối cùng.
  const remainingAdmins = DB.users.filter(x => x.id !== id && x.perms?.admin).length;
  if (u.perms?.admin && remainingAdmins === 0) {
    return alert('⛔ Không thể xoá: đây là tài khoản Quản Trị Viên (Admin) DUY NHẤT còn lại — hệ thống bắt buộc phải còn ít nhất 1 tài khoản Admin. Hãy gán quyền Admin cho 1 tài khoản khác trước khi xoá tài khoản này.');
  }
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu lần 2 trước go-live, mức Cao — Agent "bảng liên kết"):
  // toggleUserActive() (khoá tạm) đã cảnh báo đúng nếu tài khoản còn là NGƯỜI DUYỆT của hồ sơ đang chờ
  // (xem findPendingApprovalsForUsername() ngay dưới) — deleteUser() (XOÁ VĨNH VIỄN) trước đây KHÔNG có
  // cảnh báo này, dù hậu quả NẶNG HƠN khoá tạm nhiều (tài khoản biến mất hẳn, không có cách "mở khoá lại"
  // để cứu — các hồ sơ đang chờ người này duyệt kẹt vĩnh viễn, admin phải tự phát hiện + đổi người duyệt
  // trong Quy Trình & Phê Duyệt mới gỡ được). Cùng khuôn cảnh báo (không chặn cứng, vẫn cho xoá nếu admin
  // xác nhận) như toggleUserActive() — không đổi mức độ chặt chẽ của thao tác xoá, chỉ bổ sung cảnh báo.
  const pendingApprovalsBeforeDelete = findPendingApprovalsForUsername(u.username);
  if (pendingApprovalsBeforeDelete.length) {
    const lines = pendingApprovalsBeforeDelete.slice(0, 10).map(p => `• ${p.typeLabel} ${p.code || ''} — ${p.title} (${p.stepLabel})`).join('\n');
    const more = pendingApprovalsBeforeDelete.length > 10 ? `\n...và ${pendingApprovalsBeforeDelete.length - 10} hồ sơ khác.` : '';
    if (!confirm(`⚠️ Tài khoản "${u.username}" hiện đang là NGƯỜI DUYỆT của ${pendingApprovalsBeforeDelete.length} hồ sơ đang chờ xử lý:\n\n${lines}${more}\n\nSau khi XOÁ VĨNH VIỄN, các hồ sơ này sẽ KẸT LẠI (không ai duyệt được đến khi admin đổi người duyệt trong Quy Trình & Phê Duyệt) — KHÔNG thể "mở khoá lại" như khoá tạm. Vẫn muốn xoá?`)) return;
  }
  if (!confirm(`Bạn có chắc chắn muốn xóa người dùng "${u.username}" (${u.name})?`)) return;
  const usersSnapshot = JSON.parse(JSON.stringify(DB.users));
  DB.users = DB.users.filter(item => item.id !== id);
  const saved = await syncStorage('users', { usersBaseline: usersSnapshot });
  if (!saved) {
    DB.users = usersSnapshot;
    renderUsers();
    return;
  }
  logSystemAction('USER_MGM', 'DELETE_USER', `Xóa người dùng [${u.username}]`, 'SUCCESS', u.username);
  renderUsers();
  renderPermGroupsList();
}

// Vô hiệu hóa / Kích hoạt lại tài khoản — dùng khi nhân viên nghỉ việc: khác Xóa (mất hẳn dữ liệu +
// username có thể bị người khác chiếm lại sau này), vô hiệu hóa GIỮ NGUYÊN toàn bộ lịch sử hồ sơ đã
// tạo/duyệt của người đó, chỉ chặn truy cập hệ thống. Có hiệu lực NGAY LẬP TỨC kể cả phiên đang mở sẵn
// (server tự kiểm tra lại trạng thái active ở MỌI request, xem lib/auth.js requireAuth) — không cần
// đợi họ tự đăng xuất hay JWT hết hạn (tới 8 tiếng).
async function toggleUserActive(id) {
  const u = DB.users.find(item => item.id === id);
  if (!u) return;
  const willActivate = u.active === false;

  if (!willActivate && u.username === currentUser.username) {
    return alert('⛔ Không thể tự vô hiệu hóa chính tài khoản đang đăng nhập!');
  }

  const verb = willActivate ? 'mở khóa' : 'khóa';
  if (!confirm(`Bạn có chắc chắn muốn ${verb} tài khoản "${u.username}" (${u.name})?${willActivate ? '' : '\n\nSau khi khóa, người này sẽ KHÔNG đăng nhập được nữa và mọi phiên đang mở sẵn (nếu có) sẽ bị chặn ngay ở lần thao tác tiếp theo.'}`)) return;

  // Yêu cầu 2: cảnh báo (không chặn cứng) nếu tài khoản sắp khoá đang là NGƯỜI DUYỆT được chỉ định tên
  // ở bước hiện tại của 1+ hồ sơ đang chờ — chặn cứng sẽ khiến admin không khoá được 1 tài khoản nghỉ
  // việc chỉ vì 1 quy trình cấu hình lỏng lẻo, hậu quả tệ hơn cảnh báo bị bỏ qua (xem findPendingApprovalsForUsername()).
  if (!willActivate) {
    const pendingApprovals = findPendingApprovalsForUsername(u.username);
    if (pendingApprovals.length) {
      const lines = pendingApprovals.slice(0, 10).map(p => `• ${p.typeLabel} ${p.code || ''} — ${p.title} (${p.stepLabel})`).join('\n');
      const more = pendingApprovals.length > 10 ? `\n...và ${pendingApprovals.length - 10} hồ sơ khác.` : '';
      if (!confirm(`⚠️ Tài khoản "${u.username}" hiện đang là NGƯỜI DUYỆT của ${pendingApprovals.length} hồ sơ đang chờ xử lý:\n\n${lines}${more}\n\nSau khi khoá, các hồ sơ này sẽ KẸT LẠI (không ai duyệt được đến khi admin đổi người duyệt trong Quy Trình & Phê Duyệt). Vẫn muốn khoá?`)) return;
    }
  }

  // await + kiểm tra saved trước khi ghi log — trước đây gọi syncStorage() không await rồi ghi log
  // 'SUCCESS' ngay lập tức, nên nếu server từ chối lưu (VD xung đột version), Nhật ký hệ thống vẫn ghi
  // nhận đã khoá/mở khóa thành công dù trạng thái tài khoản thực tế KHÔNG đổi — khớp đúng khuôn
  // deleteUser() ở trên (đảo lại DB.users nếu lưu thất bại, chỉ ghi log khi saved === true).
  const prevActive = u.active;
  // usersSnapshot (toàn mảng, không chỉ prevActive) — cần cho cơ chế "refetch + áp lại + thử lưu lại 1
  // lần" khi 409 (xem retryUsersSaveAfterConflict() ở core.js), không chỉ để phục hồi u.active như trước.
  const usersSnapshot = JSON.parse(JSON.stringify(DB.users));
  u.active = willActivate;
  const saved = await syncStorage('users', { usersBaseline: usersSnapshot });
  if (!saved) {
    u.active = prevActive;
    renderUsers();
    return;
  }
  logSystemAction('USER_MGM', willActivate ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
    `${willActivate ? 'Mở khóa' : 'Khóa'} người dùng [${u.username}]`, 'SUCCESS', u.username);
  renderUsers();
}

// Tóm tắt nhanh các module người dùng có thể Xem/Tạo — dùng cho danh sách người dùng ở Module
// Quản trị. Trước đây đếm số field "truthy" trong perms, dễ gây hiểu nhầm vì mảng/đối tượng rỗng
// vẫn được coi là truthy dù không thực sự cấp quyền gì.
function summarizeUserPerms(perms) {
  // Giai đoạn 2 "HCRC Workspace Refresh" (11/2026): badge pill .badge-danger (app.css) thay cho chữ
  // ngoặc vuông thô — ADMIN là quyền cao nhất/rủi ro nhất hệ thống nên dùng đúng màu danger, khớp quy
  // ước 4 màu trạng thái đã chuẩn hoá (không còn mỗi nơi tự chọn màu riêng).
  if (perms.admin) return '<span class="badge-danger">👑 ADMIN — Toàn quyền hệ thống</span>';
  const hasScope = (scope) => !!(scope?.all || (scope?.depts || []).length > 0);
  const parts = [];
  // uploadAll (10/2026, "6-module"): giờ là cờ phẳng boolean — kiểm trực tiếp thay vì qua uploadDepts.
  if (perms.uploadAll) parts.push('📄 Tài liệu');
  // LỖI ĐÃ VÁ (mức Thấp, đợt rà soát v24.74→v24.81): trước đây chỉ xét submissionCreate/contractCreate —
  // người CHỈ có quyền Tải (submissionDownload/contractDownload, không có quyền Tạo) bị rơi mất tag này
  // dù vẫn thực sự có quyền thao tác trên module (tải hồ sơ Tờ Trình/Hợp Đồng).
  // submissionCreate/contractCreate/carCreate giờ là quyền PHẲNG (boolean, 10/2026 "6-module") — không
  // còn {all,depts} để hasScope() đọc, kiểm tra trực tiếp thay vì qua hasScope().
  if (perms.submissionCreate || hasScope(perms.submissionDownload)) parts.push('📜 Tờ trình');
  if (perms.contractCreate || hasScope(perms.contractDownload)) parts.push('📄 Hợp đồng');
  if (perms.paymentManage) parts.push('💰 Thanh toán');
  if (perms.vppManage) parts.push('🖇️ Quản lý VPP');
  if (perms.vppRegisterCreate) parts.push('📝 Người đăng ký VPP');
  if (perms.reportManage || perms.reportAggregate || perms.reportEntryCreate) parts.push('📅 Báo cáo định kỳ');
  if (perms.meetingBook || perms.meetingApprove || perms.meetingCancel) parts.push('📅 Phòng họp');
  // carView ĐÃ BỎ (10/2026, "Việc D" mở rộng) — cùng lý do submissionCreate/contractCreate ở trên: người
  // CHỈ có quyền Tải (carDownload, không có quyền Tạo) vẫn phải nổi tag này.
  if (perms.carCreate || hasScope(perms.carDownload)) parts.push('🚗 Xe');
  if (perms.carDispatch) parts.push('🚘 Điều hành xe');
  // officeCreate (10/2026, "6-module"): giờ là quyền PHẲNG boolean — kiểm tra trực tiếp thay vì qua hasScope().
  // officeView ĐÃ BỎ (10/2026, "Việc D" mở rộng) — cùng lý do carView ở trên.
  if ((perms.officeCreate || hasScope(perms.officeDownload)) && (perms.officeBuy || perms.officeFix)) parts.push('🏢 VP');
  if (perms.minutesCreate) parts.push('📝 Biên bản họp');
  if (perms.canViewReports) parts.push('📊 Báo cáo');
  if (perms.internalNewsCreate || perms.internalRecruitmentCreate) parts.push('📣 Truyền thông (đăng bài)');
  if (perms.internalPostApprove) parts.push('📣 Truyền thông (duyệt Góc chia sẻ)');
  if (perms.trainingManage) parts.push('🎓 Đào Tạo (quản lý toàn bộ)');
  else if (perms.trainingInstruct) parts.push('🎓 Đào Tạo (giảng viên lớp được gán)');
  if (perms.onboardingEvaluate && !perms.trainingManage) parts.push('🆕 Đánh Giá Tân Binh (đơn vị mình)');
  return parts.length ? parts.join(', ') : '<span class="text-gray-400 italic">Chưa cấp quyền module nào</span>';
}

function onUserFilterChange() {
  resetListPage('user');
  renderUsers();
}

// _hrLinkedUsernamesPrefetchInFlight (11/2026, cùng đợt bộ lọc "Chức Danh Kiêm Nhiệm") — chặn gọi
// ensureHrLinkedUsernamesLoaded() NHIỀU LẦN song song khi renderUsers() được gọi dồn dập (mỗi
// keystroke ở ô tìm kiếm) trong lúc cache còn null (chưa tải xong lần đầu) — chỉ cache (_hrLinkedUsernamesCache,
// đã có sẵn ở trên) không đủ vì nó vẫn null suốt quá trình tải, phải có cờ RIÊNG đánh dấu "đang tải".
let _hrLinkedUsernamesPrefetchInFlight = false;

function renderUsers() {
  const tbody = document.getElementById('userTableBody');
  if (!tbody) return;

  const keywordInputEl = document.getElementById('filterUserKeyword');
  const keyword = (keywordInputEl?.value || '').trim();
  const mustChangeOnly = !!document.getElementById('filterUserMustChangeOnly')?.checked;
  // "Chức Danh Kiêm Nhiệm" (11/2026) — xem chú thích đầy đủ tại checkbox tương ứng ở systemSection.html.
  const hasSecondaryOnly = !!document.getElementById('filterUserHasSecondaryPositions')?.checked;
  // "Lọc hồ sơ thiếu thông tin" (11/2026) — 4 ô gộp kiểu OR (tick nhiều ô = hiện người dùng thiếu BẤT KỲ
  // mục nào đã tick), xem chú thích đầy đủ tại khối checkbox tương ứng ở systemSection.html.
  const missingDept = !!document.getElementById('filterUserMissingDept')?.checked;
  const missingJobTitle = !!document.getElementById('filterUserMissingJobTitle')?.checked;
  const missingEmail = !!document.getElementById('filterUserMissingEmail')?.checked;
  const missingPosType = !!document.getElementById('filterUserMissingPosType')?.checked;
  const anyMissingFilterActive = missingDept || missingJobTitle || missingEmail || missingPosType;
  const userMatchesMissingFilter = (u) => {
    if (!anyMissingFilterActive) return true;
    if (missingDept && !String(u.dept || '').trim()) return true;
    if (missingJobTitle && !String(u.jobTitle || '').trim()) return true;
    if (missingEmail && !String(u.email || '').trim()) return true;
    if (missingPosType && !u.posType) return true;
    return false;
  };
  const filtered = DB.users.filter(u => matchesAnyKeyword([u.username, u.name, u.dept], keywordInputEl?._multiKeywords, keyword) &&
    (!mustChangeOnly || u.mustChangePassword) &&
    (!hasSecondaryOnly || (u.secondaryPositions || []).length > 0) &&
    userMatchesMissingFilter(u));

  // Prefetch _hrLinkedUsernamesCache (đã khai báo ở đầu file, dùng cho modal Sửa Người Dùng từ trước) —
  // TÁI DÙNG ở đây để hiện nhãn "nguồn: Hồ Sơ Nhân Sự"/"gán thủ công" trên badge Chức Danh Kiêm Nhiệm bên
  // dưới, KHÔNG gọi API riêng. Cache null (chưa tải lần nào trong phiên) -> render tạm KHÔNG có nhãn
  // nguồn, rồi tự renderUsers() lại đúng 1 lần khi tải xong (đủ nhanh, không cần chặn render ban đầu).
  if (_hrLinkedUsernamesCache === null && !_hrLinkedUsernamesPrefetchInFlight) {
    _hrLinkedUsernamesPrefetchInFlight = true;
    ensureHrLinkedUsernamesLoaded().finally(() => {
      _hrLinkedUsernamesPrefetchInFlight = false;
      renderUsers();
    });
  }

  const paginationEl = document.getElementById('paginationContainer_user');
  if (paginationEl) paginationEl.innerHTML = buildPaginationBoxHTML('user', 'renderUsers');
  const pageUsers = paginateList('user', filtered, 'renderUsers', 'người dùng');

  tbody.innerHTML = pageUsers.map(u => {
    const groups = (u.groupIds || []).map(id => DB.permGroups.find(g => g.id === id)).filter(Boolean);
    const hasOverrides = groups.length && u.permOverrides && Object.keys(u.permOverrides).length > 0;
    const isInactive = u.active === false;

    // Badge "thiếu thông tin" — CHỈ hiện đúng mục đang được tick lọc (không làm ồn bảng khi không ai lọc
    // gì cả), xem chú thích đầy đủ ở khối checkbox tương ứng.
    const missingBadges = [];
    if (missingDept && !String(u.dept || '').trim()) missingBadges.push('🏢 Thiếu Phòng Ban/Siêu Thị');
    if (missingJobTitle && !String(u.jobTitle || '').trim()) missingBadges.push('💼 Thiếu Chức Danh');
    if (missingEmail && !String(u.email || '').trim()) missingBadges.push('✉️ Thiếu Email');
    if (missingPosType && !u.posType) missingBadges.push('📍 Thiếu Vị Trí (HO/Siêu Thị)');
    const missingBadgesHtml = missingBadges.map(b =>
      `<span class="ml-1 inline-block bg-rose-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded align-middle">⚠️ ${escapeHtml(b)}</span>`
    ).join('');

    // Badge "Chức Danh Kiêm Nhiệm" — LUÔN hiện khi có (không phụ thuộc checkbox lọc đang bật hay không,
    // giống badge "Chưa đổi mật khẩu tạm"/"Đã khóa" ở trên) để admin thấy ngay cả khi đang xem danh sách
    // không lọc gì. Nguồn gốc: username có trong _hrLinkedUsernamesCache (đã liên kết Hồ Sơ Nhân Sự) thì
    // secondaryPositions đồng bộ 1 chiều TỪ hồ sơ xuống (khoá sửa ở đây); ngược lại là admin gán thủ công
    // qua "🔀 Kiêm Nhiệm Phê Duyệt Quy Trình" — xem renderSecondaryPositionsWidget() ở trên.
    const secondaryPositions = u.secondaryPositions || [];
    const isHrLinked = !!(_hrLinkedUsernamesCache && _hrLinkedUsernamesCache.has(u.username));
    const secondaryBadgesHtml = secondaryPositions.length ? (
      secondaryPositions.map(sp =>
        `<span class="ml-1 inline-block bg-blue-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded align-middle">🏷️ Kiêm nhiệm: ${escapeHtml(sp.jobTitle || '')}${sp.dept ? ' (' + escapeHtml(sp.dept) + ')' : ''}</span>`
      ).join('') +
      `<span class="ml-1 inline-block bg-gray-200 text-gray-600 text-[9px] font-semibold px-1 py-0.5 rounded align-middle">nguồn: ${isHrLinked ? 'Hồ Sơ Nhân Sự' : 'gán thủ công'}</span>`
    ) : '';

    return `
    <tr id="userRow_${u.id}" class="hover:bg-gray-50 border-b${isInactive ? ' bg-gray-50 opacity-60' : ''}">
      <td class="border p-2 font-bold font-mono text-purple-700">
        ${escapeHtml(u.username)}
        ${isInactive ? '<span class="ml-1 inline-block bg-gray-400 text-white text-[10px] font-bold px-1.5 py-0.5 rounded align-middle">🔒 Đã khóa</span>' : ''}
        ${u.mustChangePassword ? '<span class="ml-1 inline-block bg-amber-400 text-white text-[10px] font-bold px-1.5 py-0.5 rounded align-middle">🔑 Chưa đổi mật khẩu tạm</span>' : ''}
        ${missingBadgesHtml}
        ${secondaryBadgesHtml}
      </td>
      <td class="border p-2 font-semibold">${escapeHtml(u.name)}</td>
      <td class="border p-2 text-xs">✉️ ${escapeHtml(u.email || 'N/A')}<br>📞 ${escapeHtml(u.phone || 'N/A')}</td>
      <td class="border p-2">${escapeHtml(u.dept)}</td>
      <td class="border p-2 text-xs">
        ${groups.map(g => `<span class="inline-block bg-purple-100 text-purple-700 font-bold px-1.5 py-0.5 rounded mb-1 mr-1">🗂️ ${escapeHtml(g.name)}</span>`).join('')}
        ${hasOverrides ? `<span class="inline-block bg-blue-100 text-blue-700 font-bold px-1.5 py-0.5 rounded mb-1 ml-1">+ tuỳ chỉnh riêng</span>` : ''}
        ${groups.length ? '<br>' : ''}
        ${summarizeUserPerms(u.perms)}
      </td>
      <td class="border p-2 text-center space-x-1">
        <button data-op="editUser" data-arg0="${u.id}" class="text-blue-600 font-bold hover:underline">Sửa</button>
        <button data-op="deleteUser" data-arg0="${u.id}" class="text-red-600 font-bold hover:underline">Xóa</button>
        <button data-op="toggleUserActive" data-arg0="${u.id}" class="${isInactive ? 'text-emerald-600' : 'text-amber-600'} font-bold hover:underline">${isInactive ? 'Mở' : 'Khóa'}</button>
      </td>
    </tr>
  `;
  }).join('');

  // Bulk Gán/Gỡ Nhóm Phân Quyền (10/2026) — lựa chọn người dùng giờ nằm Ở RIÊNG 1 ô tìm-kiếm-gõ-chọn-
  // nhiều-người (userBulkPeoplePicker, xem renderUserBulkPeoplePicker() ở module-admin-permgroups.js),
  // KHÔNG còn gắn với bảng này nữa — đổi trang/lọc lại bảng KHÔNG còn làm mất lựa chọn đang có (khác hẳn
  // trước đây dùng checkbox từng dòng). Vì vậy KHÔNG reset gì ở đây, chỉ làm mới options của ô chọn Nhóm
  // (danh sách nhóm có thể vừa đổi) — ô chọn người dùng tự refresh candidates mà vẫn giữ lựa chọn cũ
  // trong renderUserBulkPeoplePicker().
  if (typeof renderUserBulkGroupSelect === 'function') renderUserBulkGroupSelect();
  if (typeof renderUserBulkPeoplePicker === 'function') renderUserBulkPeoplePicker();
}

// downloadXlsxFromServer() — CHUYỂN sang public/js/core.js (file luôn nạp EAGER) — xem chú thích ở đó.
// Trước đây định nghĩa Ở ĐÂY (cụm lazy-load "admin-permgroups") khiến module-vanhanh.js/module-dongphuc.js/
// module-hcrcdonghanh.js/module-logsystem-trash.js/module-baocaoquantri(-preview).js phải nạp kéo theo
// TOÀN BỘ cụm "admin-permgroups" (315KB/82KB gzip, kéo theo luôn module Đào Tạo 205KB không liên quan
// qua vòng phụ thuộc SCC) chỉ vì gọi thẳng hàm này không qua ensureFnReady().

// File mẫu ĐỒNG NHẤT với đủ 9 trường của form tạo/sửa người dùng tay (Vị Trí/Tên đăng nhập/Mật khẩu/
// Họ và Tên/Email/Số điện thoại/Phòng Ban/Chức Danh/Ngày Vào Làm Việc — xem #userIdentityFields ở
// systemSection.html), thay vì chỉ 6 trường như trước (thiếu hẳn postype/startdate, jobtitle có ở
// parser nhưng chưa từng xuất hiện trong file mẫu tải về). 2 dòng mẫu minh hoạ cả 2 trường hợp HO
// (dept = Phòng Ban, có điền jobtitle/startdate) và Siêu Thị (dept = tên Siêu Thị, để trống 2 cột tuỳ
// chọn) — postype/dept/jobtitle/startdate đều bị validateImportedUserRow() (bên dưới) đối chiếu NGHIÊM
// NGẶT với danh mục thật khi nhập lại, chặn cứng dòng nào không khớp (theo yêu cầu trực tiếp người
// dùng), nên cột thứ tự ở đây khớp đúng USER_IMPORT_COLUMNS (lib/adminExport.js) để cơ chế đọc theo VỊ
// TRÍ vẫn đúng nếu ai đó lỡ xoá dòng tiêu đề.
// numFmt: '@' (Định Dạng Văn Bản) cho cột username/pass — LỖI ĐÃ VÁ (10/2026): nếu admin/nhân viên gõ
// tài khoản/mật khẩu là chuỗi TOÀN SỐ có số 0 ở đầu (VD SĐT "0987654321" hoặc mật khẩu tạm kiểu ngày
// sinh "080199") vào ô đang định dạng "General"/"Number", Excel TỰ HIỂU đó là số và CẮT MẤT số 0 đứng
// đầu ngay khi gõ (lưu thành 987654321) — nhân viên vẫn đăng nhập bằng chuỗi gốc "0987654321" như đã
// gõ, hệ thống báo sai tài khoản/mật khẩu dù họ gõ đúng. Ép 2 cột này thành Văn Bản NGAY TỪ FILE MẪU để
// chặn từ gốc (Excel không tự động chuyển đổi số trong ô đã định dạng Văn Bản) — xem buildGenericWorkbook()
// (lib/adminExport.js). Không khắc phục được cho file KHÔNG xuất phát từ mẫu này (số 0 đã mất ngay tại
// Excel, không phải lỗi khi hệ thống đọc lại) — xem thêm cảnh báo lúc xem trước ở
// renderUsersImportPreview().
function downloadUserTemplate() {
  // Dropdown Excel theo danh mục (10/2026, yêu cầu người dùng: "tránh gõ sai chính tả khi làm file") —
  // GỘP CHUNG cả HO lẫn Siêu Thị vào 1 dropdown duy nhất cho dept/jobtitle (không cascading theo postype
  // — Excel Data Validation không hỗ trợ "dropdown đổi theo ô khác" đơn giản như dropdown thường; người
  // dùng đã xác nhận chấp nhận phương án đơn giản này). Validate NGHIỆP VỤ thật khi Nhập vẫn giữ NGUYÊN
  // ở validateImportedUserRow() (vẫn chặn cứng nếu chọn sai tổ hợp posType/dept) — dropdown chỉ hỗ trợ
  // gõ đúng chính tả, không thay thế bước kiểm tra đó.
  const deptDropdownOptions = [...new Set([...(DB.depts || []), ...(DB.stores || [])])];
  const jobTitleDropdownOptions = [...new Set([...(DB.jobTitles || []), ...((DB.storeJobTitles || []).map(t => t.label))])];
  const posTypeDropdownOptions = (DB.positionTypes && DB.positionTypes.length) ? DB.positionTypes.map(p => p.key) : ['HO', 'STORE'];
  const khoiBanDropdownOptions = (DB.deptGroups || []).map(g => g.name);
  downloadXlsxFromServer('user_template.xlsx', 'Mẫu Người Dùng',
    [
      { header: 'username', key: 'username', width: 16, numFmt: '@' },
      { header: 'pass', key: 'pass', width: 14, numFmt: '@' },
      { header: 'name', key: 'name', width: 22 },
      { header: 'email', key: 'email', width: 24 },
      { header: 'phone', key: 'phone', width: 14 },
      { header: 'dept', key: 'dept', width: 20, dropdownOptions: deptDropdownOptions },
      { header: 'jobtitle', key: 'jobtitle', width: 20, dropdownOptions: jobTitleDropdownOptions },
      { header: 'postype', key: 'postype', width: 12, dropdownOptions: posTypeDropdownOptions },
      { header: 'startdate', key: 'startdate', width: 14 },
      // khoiban (10/2026, Khối/Ban — v24.16) — CHỈ áp dụng khi postype=HO, để trống với Siêu Thị/vị trí
      // tự thêm (khớp đúng readUserFormState()/populateUserKhoiBanOptions() ở module-admin-submissiongroups.js).
      { header: 'khoiban', key: 'khoiban', width: 18, dropdownOptions: khoiBanDropdownOptions },
      // permgroups (9/2026) — TÊN Nhóm Phân Quyền (1 hoặc nhiều, phân tách ";"), TUỲ CHỌN — để trống =
      // user mới không thuộc nhóm nào (giữ nguyên hành vi cũ, mặc định không quyền gì). KHÔNG làm
      // dropdown vì cột này cho phép NHIỀU giá trị phân tách ";" — dropdown 1-giá-trị không áp dụng được.
      { header: 'permgroups', key: 'permgroups', width: 28 }
    ],
    [
      // Mật khẩu mẫu ĐỔI khỏi "123456" (thuần số, LUÔN bị validatePasswordStrength() từ chối — làm hỏng cả
      // batch import nếu admin dùng nguyên dòng mẫu) sang mẫu hợp lệ theo đúng chính sách hiện hành (tối
      // thiểu 8 ký tự, đủ chữ+số+ký tự đặc biệt — xem lib/passwordPolicy.js).
      { username: 'user1', pass: 'MatKhau@2024', name: 'Nguyen Van One', email: 'user1@company.com', phone: '0901234567', dept: 'Phong Nhan Su', jobtitle: 'Nhan vien', postype: 'HO', startdate: '2024-01-15', khoiban: '', permgroups: '' },
      { username: 'user2', pass: 'MatKhau@2024', name: 'Tran Thi Two', email: 'user2@company.com', phone: '0909876543', dept: 'Sieu Thi Quan 1', jobtitle: '', postype: 'STORE', startdate: '', khoiban: '', permgroups: '' }
    ]
  );
}

// KHÔNG export cột mật khẩu — server không còn gửi mật khẩu (dù đã hash) về trình duyệt cho bất kỳ
// ai, kể cả admin, nên không có gì để xuất ra đây nữa (và không nên có, dù là hash).
function exportUsersExcel() {
  const columns = [
    { header: 'username', key: 'username', width: 16 },
    { header: 'name', key: 'name', width: 22 },
    { header: 'email', key: 'email', width: 24 },
    { header: 'phone', key: 'phone', width: 14 },
    { header: 'dept', key: 'dept', width: 20 },
    { header: 'jobTitle', key: 'jobTitle', width: 20 },
    // khoiBan (10/2026, v24.16) — tên Khối/Ban (không phải id) để đọc trực tiếp được, khớp cách
    // downloadUserTemplate()/parseUsersImportXlsx() đọc/ghi cột "khoiban" bằng TÊN.
    { header: 'khoiBan', key: 'khoiBan', width: 18 }
  ];
  const rows = DB.users.map(u => {
    // u.khoiBan lưu id (xem populateUserKhoiBanOptions()/module-admin-submissiongroups.js) — export ra
    // TÊN cho dễ đọc/khớp cách nhập lại (parseUsersImportXlsx() đọc "khoiban" bằng TÊN, tự dò lại id).
    const group = (DB.deptGroups || []).find(g => String(g.id) === String(u.khoiBan || ''));
    return { username: u.username, name: u.name, email: u.email || '', phone: u.phone || '', dept: u.dept, jobTitle: u.jobTitle || '', khoiBan: group ? group.name : '' };
  });
  downloadXlsxFromServer('hws_users_export.xlsx', 'Người Dùng', columns, rows);
}

// Import Excel Người Dùng — đợt 10/2026: đổi từ "âm thầm bỏ qua username trùng" sang "cảnh báo trước,
// người dùng tự chọn ghi đè/bỏ qua từng dòng" (cùng chính sách đã áp dụng cho Hồ Sơ Nhân Sự/Ngân Sách).
// 2 pha: onUsersImportFileChange() chỉ đọc + hiện bảng xem trước (KHÔNG ghi gì), confirmUsersImport()
// mới thật sự ghi sau khi người dùng xác nhận từng dòng.
let usersImportPreviewItems = [];

// Đối chiếu NGHIÊM NGẶT 4 trường Vị Trí Làm Việc/Phòng Ban/Chức Danh/Ngày Vào Làm Việc của 1 dòng import
// với đúng danh mục đang áp dụng cho form tạo tay (yêu cầu trực tiếp người dùng 10/2026: "khi import mà
// các trường như chức danh, phòng ban, vị trí, ngày vào vừa khớp format chưa khớp với khai báo thì phải
// yêu cầu điền thông tin đúng, chặn lại ngay") — KHÔNG tự suy đoán/mặc định giá trị nào, sai bất kỳ
// trường nào cũng trả về lỗi để renderUsersImportPreview() chặn cứng cả dòng (không có checkbox), khác
// hẳn cách dept ở form tay luôn có sẵn giá trị hợp lệ do chọn từ dropdown. server (parseUsersImportXlsx)
// chỉ đọc thô/không có logic nghiệp vụ gì — toàn bộ validate danh mục nằm ở đây vì chỉ client mới có sẵn
// DB.positionTypes/DB.depts/DB.stores/DB.jobTitles/DB.storeJobTitles.
// Vị Trí Làm Việc (10/2026) — danh mục MỞ, không còn giới hạn cứng HO/STORE: bất kỳ key nào đang có
// trong DB.positionTypes đều hợp lệ (xem getPosType*() ở core.js), so KHÔNG phân biệt hoa/thường.
// So khớp tên (Phòng Ban/Chức Danh/Khối-Ban/Nhóm Phân Quyền) KHÔNG phân biệt hoa/thường VÀ không phân
// biệt dạng tổ hợp Unicode NFC/NFD (rà soát 9/2026: file Excel gõ/dán từ nguồn khác có thể lưu tiếng
// Việt ở dạng NFD — dấu là ký tự tổ hợp riêng — trong khi danh mục hệ thống luôn ở dạng NFC; 2 chuỗi
// NHÌN GIỐNG HỆT nhau nhưng so sánh strict sẽ RA KHÁC NHAU nếu không chuẩn hoá trước, khiến dòng bị chặn
// nhầm "không có trong danh mục" dù người dùng gõ đúng — cùng tinh thần .normalize() mà các Excel import
// khác trong hệ thống đã áp dụng, VD lib/vppCatalog.js normalizeHeader()).
function normalizeVnCompareKey(s) {
  return String(s || '').trim().normalize('NFC').toLowerCase();
}

// fieldErrors (10/2026, tính năng "sửa ngay trong dòng lỗi" — yêu cầu người dùng: "import 100 dòng chỉ
// 1 dòng lỗi, cho tôi sửa luôn tại chỗ, không phải huỷ nhập lại cả file") — gắn THÊM 1 bản đồ field ->
// thông điệp lỗi bên cạnh mảng `errors` phẳng vẫn giữ nguyên (hiển thị tóm tắt ở cột "Ghi chú"), để
// renderUserImportFixRow() (bên dưới) biết CHÍNH XÁC field nào đang sai mà không phải suy luận lại từ
// chuỗi tiếng Việt. `isExisting`: true nếu username đã trùng 1 tài khoản có sẵn (ghi đè, không tạo mới)
// — gộp luôn kiểm tra mật khẩu vào đây (trước đây tách riêng ở onUsersImportFileChange(), nay cần 1 hàm
// DUY NHẤT re-validate được 1 dòng sau khi sửa tại chỗ, không lặp lại logic ở 2 nơi).
function validateImportedUserRow(r, isExisting) {
  const errors = [];
  const fieldErrors = {};
  const normalized = {};

  const posTypeRaw = String(r.posType || '').trim().toUpperCase();
  const posTypeEntry = (DB.positionTypes || []).find(t => t.key.toUpperCase() === posTypeRaw);
  if (posTypeEntry) {
    normalized.posType = posTypeEntry.key;
  } else {
    const validKeys = (DB.positionTypes || []).map(t => t.key).join('/') || 'HO/STORE';
    const msg = `Vị Trí Làm Việc "${r.posType || ''}" không hợp lệ — phải là ${validKeys}`;
    errors.push(msg); fieldErrors.posType = msg;
  }

  const deptRaw = String(r.dept || '').trim();
  const deptLabel = normalized.posType ? getPosTypeLabel(normalized.posType) : '';
  if (!deptRaw) {
    const msg = 'Thiếu Phòng Ban/Siêu Thị/Địa Điểm';
    errors.push(msg); fieldErrors.dept = msg;
  } else if (normalized.posType) {
    const catalog = getPosTypeLocations(normalized.posType);
    const match = catalog.find(d => normalizeVnCompareKey(d) === normalizeVnCompareKey(deptRaw));
    if (match) normalized.dept = match;
    else {
      const msg = `Phòng Ban/Địa Điểm "${deptRaw}" không có trong danh mục của Vị Trí Làm Việc "${deptLabel}"`;
      errors.push(msg); fieldErrors.dept = msg;
    }
  }

  // Chức Danh — TUỲ CHỌN (khớp uJobTitle luôn có sẵn "-- Chưa gán --" ở form tay), chỉ chặn khi CÓ điền
  // mà không khớp danh mục.
  const jobTitleRaw = String(r.jobTitle || '').trim();
  if (!jobTitleRaw) {
    normalized.jobTitle = '';
  } else if (normalized.posType) {
    const catalog = getPosTypeJobTitles(normalized.posType);
    const match = catalog.find(t => normalizeVnCompareKey(t) === normalizeVnCompareKey(jobTitleRaw));
    if (match) normalized.jobTitle = match;
    else {
      const msg = `Chức Danh "${jobTitleRaw}" không có trong danh mục của Vị Trí Làm Việc "${deptLabel}"`;
      errors.push(msg); fieldErrors.jobTitle = msg;
    }
  }

  // Khối/Ban (10/2026, v24.16) — CHỈ áp dụng khi Vị Trí Làm Việc = HO (khớp readUserFormState()/
  // onUserPosTypeChange() ở module-admin-submissiongroups.js: Siêu Thị/vị trí tự thêm luôn khoiBan=''),
  // TUỲ CHỌN kể cả khi HO (để trống hợp lệ). Cột Excel ghi TÊN Khối/Ban (dễ đọc/tự tay gõ), tự dò lại
  // đúng id lưu trên user.khoiBan (xem populateUserKhoiBanOptions(), option value=id).
  const khoiBanRaw = String(r.khoiBan || '').trim();
  if (!khoiBanRaw || normalized.posType !== 'HO') {
    normalized.khoiBan = '';
  } else {
    const match = (DB.deptGroups || []).find(g => normalizeVnCompareKey(g.name) === normalizeVnCompareKey(khoiBanRaw));
    if (match) normalized.khoiBan = String(match.id);
    else {
      const msg = `Khối/Ban "${khoiBanRaw}" không có trong danh mục (chỉ áp dụng khi Vị Trí Làm Việc = HO)`;
      errors.push(msg); fieldErrors.khoiBan = msg;
    }
  }

  // Ngày Vào Làm Việc — TUỲ CHỌN (khớp uStartDate "Để trống hợp lệ" ở form tay), chỉ chặn khi CÓ điền mà
  // không phải ngày thật hợp lệ. parseUsersImportXlsx() đã chuẩn hoá ô Excel dạng ngày thật về
  // "YYYY-MM-DD" — giá trị không nhận diện được sẽ được trả nguyên văn để bị chặn rõ ràng ở đây thay vì
  // âm thầm bỏ qua.
  const startDateRaw = String(r.startDate || '').trim();
  if (!startDateRaw) {
    normalized.startDate = '';
  } else {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDateRaw);
    const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
    const isRealDate = !!(m && d && !isNaN(d) && d.getUTCFullYear() === Number(m[1]) && (d.getUTCMonth() + 1) === Number(m[2]) && d.getUTCDate() === Number(m[3]));
    if (isRealDate) normalized.startDate = startDateRaw;
    else {
      const msg = `Ngày Vào Làm Việc "${startDateRaw}" không đúng định dạng ngày hợp lệ (YYYY-MM-DD)`;
      errors.push(msg); fieldErrors.startDate = msg;
    }
  }

  // Nhóm Phân Quyền (9/2026, rà soát chuyên sâu 4-agent song song) — TUỲ CHỌN (để trống hợp lệ = không
  // gán nhóm nào, khớp defaultNewUserPerms() ở confirmUsersImport() bên dưới). Chuỗi TÊN nhóm phân tách
  // ";" (đổi tên hay đụng dấu phẩy trong tên nhóm — tên nhóm phân quyền vốn không chứa dấu phẩy nhưng có
  // thể có dấu "/" như "Văn Phòng (Mua/Sửa)"), mỗi tên tự dò lại đúng id khớp DB.permGroups[].name, cùng
  // khuôn Khối/Ban ở trên. Dòng nào có TÊN không khớp danh mục thì chặn cứng (errors), không âm thầm bỏ
  // qua nhóm đó (tránh tạo user thiếu đúng quyền admin tưởng đã gán).
  const permGroupsRaw = String(r.permGroups || '').trim();
  if (!permGroupsRaw) {
    normalized.groupIds = [];
  } else {
    const names = permGroupsRaw.split(';').map(n => n.trim()).filter(Boolean);
    const groupIds = [];
    const badNames = [];
    names.forEach(n => {
      const match = (DB.permGroups || []).find(g => normalizeVnCompareKey(g.name) === normalizeVnCompareKey(n));
      if (match) groupIds.push(match.id);
      else badNames.push(n);
    });
    normalized.groupIds = groupIds;
    if (badNames.length) {
      const msg = badNames.map(n => `Nhóm Phân Quyền "${n}" không có trong danh mục`).join('; ');
      errors.push(msg); fieldErrors.permGroups = msg;
    }
  }

  // Mật khẩu — CHỈ có ý nghĩa với dòng THÊM MỚI thật (ghi đè giữ nguyên mật khẩu cũ, không bao giờ đụng
  // tới). Gộp vào đây (trước đây kiểm tra riêng ở onUsersImportFileChange()) để onUsersImportRowFieldEdit()
  // re-validate lại được 1 dòng bằng ĐÚNG 1 hàm, không lặp lại logic ở 2 nơi dễ lệch nhau.
  if (!isExisting) {
    const passError = validateImportedUserPassword(r.pass);
    if (passError) {
      const msg = `Mật khẩu: ${passError}`;
      errors.push(msg); fieldErrors.pass = msg;
    }
  }

  return { errors, fieldErrors, normalized };
}

// Mirror CHÍNH XÁC lib/passwordPolicy.js validatePasswordStrength() — trước đây import Excel KHÔNG hề
// kiểm tra độ mạnh mật khẩu ở bước xem trước (chỉ server prepareUsersForSave() chặn), nên 1 dòng mật
// khẩu yếu/rỗng trong file làm HỎNG CẢ BATCH lúc bấm xác nhận (server từ chối NGUYÊN mảng users) mà
// người dùng không biết TRƯỚC là dòng nào gây ra — nay chặn NGAY ở bảng xem trước, khớp đúng cách các
// trường khác (dept/jobTitle/posType) đã làm.
const USERS_IMPORT_COMMON_WEAK_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', '11111111', '87654321',
  'password', 'password1', 'password123', 'qwertyui', 'qwerty123',
  'abc123456', 'matkhau123', 'admin123', 'admin1234', 'changeme', 'changeme123'
]);
function validateImportedUserPassword(pass) {
  if (!pass || pass.length < 8) return 'Mật khẩu phải có ít nhất 8 ký tự';
  if (USERS_IMPORT_COMMON_WEAK_PASSWORDS.has(pass.toLowerCase())) return 'Mật khẩu quá phổ biến/dễ đoán, vui lòng chọn mật khẩu khác';
  if (!/[A-Za-z]/.test(pass) || !/[0-9]/.test(pass) || !/[^A-Za-z0-9]/.test(pass)) return 'Mật khẩu cần có đủ chữ, số và ký tự đặc biệt';
  return null;
}

async function onUsersImportFileChange(evt) {
  const file = evt.target.files[0];
  if (!file) return;
  evt.target.value = ''; // cho phép chọn lại đúng cùng 1 file lần sau nếu cần import lại

  const formData = new FormData();
  formData.append('file', file);
  let rows;
  try {
    const res = await fetch('/api/admin/users/import-xlsx', { method: 'POST', body: formData });
    if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return alert(body.error || 'Không đọc được nội dung file Excel');
    rows = body.rows;
  } catch (e) {
    return alert('⛔ Không thể kết nối tới máy chủ: ' + e.message);
  }

  // duplicateInFile (gắn sẵn ở server, lib/importDedup.js): 2 dòng trùng username NGAY TRONG file này.
  // duplicateExisting: tự tính ở client (đã có sẵn DB.users, không cần round-trip) — khớp ĐÚNG 1 tài
  // khoản đang có, cho phép chọn "Ghi đè thông tin" (chỉ họ tên/email/SĐT/phòng ban — KHÔNG bao giờ đụng
  // tới username/mật khẩu/quyền hạn của tài khoản đã có) thay vì chỉ bỏ qua.
  // LỖI THẬT đã vá (10/2026): trước đây chỉ .trim().toLowerCase() — KHÔNG chuẩn hoá Unicode NFC/NFD như
  // normalizeVnCompareKey() đã áp dụng cho dept/jobTitle/khoiBan/permGroups ở validateImportedUserRow()
  // ngay bên dưới — username có dấu tiếng Việt gõ/copy từ nguồn khác dạng NFD (VD macOS) không khớp được
  // bản NFC đang lưu trong hệ thống, dòng đó rơi nhầm sang "add" (thêm mới) thay vì "overwrite" dù CÙNG 1
  // người, để lộ khe hở tạo trùng tài khoản. Dùng chung đúng 1 hàm chuẩn hoá cho MỌI so khớp chuỗi tiếng
  // Việt trong file này.
  const existingByUsername = new Map(DB.users.map(u => [normalizeVnCompareKey(u.username), u]));
  usersImportPreviewItems = rows.map((r, idx) => {
    const existing = existingByUsername.get(normalizeVnCompareKey(r.username));
    const { errors, fieldErrors, normalized } = validateImportedUserRow(r, !!existing);
    // Cảnh báo (KHÔNG chặn — không đủ chắc chắn để coi là lỗi) khi username đọc được là chuỗi TOÀN SỐ:
    // rủi ro thật đã ghi ở downloadUserTemplate() — nếu file không xuất phát từ mẫu (numFmt Văn Bản) và
    // ô đang ở định dạng "General"/"Number", Excel tự cắt mất số 0 đứng đầu (VD SĐT "0987654321" thành
    // "987654321") NGAY TẠI EXCEL, hệ thống đọc lại đúng những gì còn sót, không có cách nào khôi phục
    // lại số 0 đã mất — chỉ có thể cảnh báo để người nhập tự đối chiếu lại file gốc trước khi xác nhận.
    const usernameLooksNumericOnly = /^[0-9]+$/.test(String(r.username || '').trim());
    return {
      ...r, _idx: idx, errors, fieldErrors, normalized, usernameLooksNumericOnly,
      duplicateExisting: !!existing,
      // 'add' (mặc định, không trùng/không lỗi) | 'skip' (mặc định cho dòng trùng/dòng lỗi) | 'overwrite'
      action: (errors.length || r.duplicateInFile || existing) ? 'skip' : 'add'
    };
  });
  renderUsersImportPreview();
}

// Sửa NGAY TRONG DÒNG LỖI (10/2026, yêu cầu người dùng: "import 100 dòng chỉ 1 dòng lỗi, cho tôi sửa
// luôn tại chỗ — department sai thì chọn lại đúng trong danh mục, SĐT/email sai thì gõ lại — không phải
// huỷ nhập lại cả file"). Gọi qua data-op-input/data-op-change ở renderUserImportFixRow() bên dưới —
// field là tên cột raw (username/name/email/phone/pass/posType/dept/jobTitle/khoiBan/startDate/
// permGroups), value là giá trị người dùng vừa gõ/chọn. Re-validate lại NGAY đúng 1 dòng này bằng đúng
// validateImportedUserRow() (không lặp lại logic riêng), rồi render lại toàn bộ bảng — đổi posType cần
// nạp lại đúng danh mục dept/jobTitle/khoiBan phụ thuộc nên không thể chỉ vá riêng 1 ô DOM.
function onUsersImportRowFieldEdit(idxStr, field, value) {
  const it = usersImportPreviewItems.find(x => x._idx === Number(idxStr));
  if (!it) return;
  it[field] = value;
  const { errors, fieldErrors, normalized } = validateImportedUserRow(it, it.duplicateExisting);
  it.errors = errors; it.fieldErrors = fieldErrors; it.normalized = normalized;
  // Hết lỗi -> tự chuyển sang trạng thái sẵn sàng (khớp ĐÚNG công thức action mặc định lúc đọc file lần
  // đầu ở onUsersImportFileChange() — dòng trùng (duplicateInFile/duplicateExisting) vẫn mặc định "Bỏ
  // qua" như hành vi gốc, chỉ dòng hoàn toàn mới-không-trùng mới tự tick "Thêm"), theo đúng xác nhận của
  // người dùng ("tự tick Thêm luôn") — không cần tick tay lại sau khi vừa sửa xong.
  if (!errors.length) {
    it.action = (it.duplicateInFile || it.duplicateExisting) ? 'skip' : 'add';
  }
  renderUsersImportPreview();
}

function renderUsersImportPreview() {
  const items = usersImportPreviewItems;
  const errorCount = items.filter(it => it.errors.length).length;
  const dupCount = items.filter(it => !it.errors.length && (it.duplicateInFile || it.duplicateExisting)).length;
  document.getElementById('uImportStatus').innerText = `Đọc được ${items.length} dòng`
    + (errorCount ? `, ${errorCount} dòng LỖI (bị chặn — sửa lại file rồi tải lên lại).` : '')
    + (dupCount ? `, ${dupCount} dòng TRÙNG (đã chọn "Bỏ qua" sẵn — tự đổi nếu muốn ghi đè/vẫn thêm).` : '.');
  document.getElementById('uImportPreviewBody').innerHTML = items.map((it) => {
    const hasError = it.errors.length > 0;
    let note;
    if (hasError) note = `⛔ ${it.errors.join('; ')}`;
    else if (it.duplicateExisting) note = '⚠️ Username đã có tài khoản';
    else if (it.duplicateInFile) note = '⚠️ Trùng dòng khác trong file này';
    else if (it.usernameLooksNumericOnly) note = '👀 Username toàn số — kiểm tra lại file gốc xem Excel có làm mất số 0 ở đầu không (VD SĐT)';
    else note = '';
    // Dòng lỗi KHÔNG có checkbox/select gì cả — chặn cứng ngay từ bảng xem trước, khớp đúng pattern
    // "không thể tick" đã dùng cho dòng !found ở Ma Trận Phân Quyền (module-admin-permgroups.js).
    let actionControl;
    if (hasError) {
      actionControl = '';
    } else if (it.duplicateExisting) {
      actionControl = `<select data-op-change="onUsersImportRowActionChange" data-arg0="${it._idx}" data-arg-value="1" class="border rounded text-xs p-0.5">
        <option value="skip" ${it.action === 'skip' ? 'selected' : ''}>Bỏ qua</option>
        <option value="overwrite" ${it.action === 'overwrite' ? 'selected' : ''}>Ghi đè thông tin</option>
      </select>`;
    } else {
      actionControl = `<input type="checkbox" data-op-change="onUsersImportRowToggle" data-arg0="${it._idx}" ${it.action === 'add' ? 'checked' : ''}>`;
    }
    const posTypeLabel = it.normalized.posType ? getPosTypeLabel(it.normalized.posType) : (it.posType || '');
    const mainRow = `<tr class="border-t${hasError ? ' bg-red-50 text-gray-500' : (note ? ' bg-amber-50' : '')}">
      <td class="p-1.5">${actionControl}</td>
      <td class="p-1.5">${escapeHtml(it.username || '')}</td>
      <td class="p-1.5">${escapeHtml(it.name || '')}</td>
      <td class="p-1.5">${escapeHtml(it.dept || '')}</td>
      <td class="p-1.5">${escapeHtml(posTypeLabel)}</td>
      <td class="p-1.5 ${hasError ? 'text-red-700 font-semibold' : 'text-amber-700'}">${escapeHtml(note)}</td>
    </tr>`;
    // "Sửa ngay trong dòng" (10/2026) — CHỈ render cho dòng đang lỗi (renderUserImportFixRow() ngay
    // dưới): tránh phải huỷ nhập lại cả file chỉ vì 1 dòng sai (xem chú thích đầy đủ tại
    // onUsersImportRowFieldEdit()).
    return hasError ? mainRow + renderUserImportFixRow(it) : mainRow;
  }).join('');
  document.getElementById('uImportPreviewWrap').classList.remove('hidden');
}

// Khung sửa tại chỗ cho 1 dòng ĐANG LỖI — luôn hiện đủ MỌI trường gốc của dòng (không chỉ riêng trường
// đang báo lỗi): username/name/email/phone/pass có thể không bị chặn bởi validateImportedUserRow() (hệ
// thống hiện không kiểm tra định dạng SĐT/Email) nhưng người dùng vẫn có thể muốn sửa luôn nhân tiện khi
// đang mở dòng này ra (yêu cầu thực tế: "số điện thoại sai hoặc thông tin gì đấy sai tôi có thể sửa
// luôn"). posType/dept/jobTitle/khoiBan dùng ĐÚNG danh mục cascading như form "+ Thêm Người Dùng Mới"
// (getPosTypeLocations()/getPosTypeJobTitles(), xem module-admin-submissiongroups.js) — chọn trong
// dropdown thay vì gõ tay nên không thể gõ sai chính tả lần nữa.
function renderUserImportFixRow(it) {
  const idx = it._idx;
  const posTypes = (DB.positionTypes && DB.positionTypes.length) ? DB.positionTypes : [{ key: 'HO', label: 'HO (Văn phòng)' }, { key: 'STORE', label: 'Siêu Thị' }];
  const rawPosType = String(it.posType || '').trim().toUpperCase();
  const effectivePosType = it.normalized.posType || (posTypes.find(t => t.key.toUpperCase() === rawPosType) ? rawPosType : (posTypes[0] && posTypes[0].key) || '');
  const deptOptions = effectivePosType ? getPosTypeLocations(effectivePosType) : [];
  const jobTitleOptions = effectivePosType ? getPosTypeJobTitles(effectivePosType) : [];

  // Ô ngày (type="date") dùng data-op-change thay vì data-op-input — "input" không bắn đáng tin cậy ở
  // mọi trình duyệt khi chọn qua lịch popup (khác gõ tay từng ký tự của ô text thường).
  const textInput = (name, value, placeholder, type) => `<input type="${type || 'text'}" value="${escapeHtml(value || '')}" placeholder="${escapeHtml(placeholder || '')}"
    data-op-${type === 'date' ? 'change' : 'input'}="onUsersImportRowFieldEdit" data-arg0="${idx}" data-arg1="${name}" data-arg-value="2" class="border rounded text-xs p-1 w-full">`;
  const selectInput = (name, currentRaw, options, allowEmpty) => `<select data-op-change="onUsersImportRowFieldEdit" data-arg0="${idx}" data-arg1="${name}" data-arg-value="2" class="border rounded text-xs p-1 w-full bg-white">
    ${allowEmpty ? '<option value="">-- Chưa gán --</option>' : ''}
    ${options.map(o => `<option value="${escapeHtml(o)}" ${normalizeVnCompareKey(o) === normalizeVnCompareKey(currentRaw) ? 'selected' : ''}>${escapeHtml(o)}</option>`).join('')}
  </select>`;
  const field2 = (label, controlHtml) => `<div class="min-w-[9rem] flex-1"><div class="text-[10px] text-gray-500 font-semibold mb-0.5">${escapeHtml(label)}</div>${controlHtml}</div>`;

  const parts = [
    field2('Tên đăng nhập', textInput('username', it.username)),
    field2('Họ Tên', textInput('name', it.name)),
    field2('Email', textInput('email', it.email, '', 'email')),
    field2('Số Điện Thoại', textInput('phone', it.phone)),
    field2('Vị Trí Làm Việc', `<select data-op-change="onUsersImportRowFieldEdit" data-arg0="${idx}" data-arg1="posType" data-arg-value="2" class="border rounded text-xs p-1 w-full bg-white">
      ${posTypes.map(t => `<option value="${escapeHtml(t.key)}" ${t.key === effectivePosType ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}
    </select>`),
    field2('Phòng Ban/Địa Điểm', deptOptions.length ? selectInput('dept', it.dept, deptOptions, false) : textInput('dept', it.dept, '-- Danh mục rỗng, gõ tay --')),
    field2('Chức Danh (tuỳ chọn)', jobTitleOptions.length ? selectInput('jobTitle', it.jobTitle, jobTitleOptions, true) : textInput('jobTitle', it.jobTitle, '-- Chưa gán --'))
  ];
  if (effectivePosType === 'HO') {
    const khoiBanNames = (DB.deptGroups || []).map(g => g.name);
    parts.push(field2('Khối/Ban (tuỳ chọn)', khoiBanNames.length ? selectInput('khoiBan', it.khoiBan, khoiBanNames, true) : textInput('khoiBan', it.khoiBan, '-- Chưa có danh mục --')));
  }
  parts.push(field2('Ngày Vào Làm (tuỳ chọn)', textInput('startDate', it.startDate, 'YYYY-MM-DD', 'date')));
  parts.push(field2('Nhóm Phân Quyền (tuỳ chọn)', textInput('permGroups', it.permGroups, 'Tên nhóm;Tên nhóm khác')));
  if (!it.duplicateExisting) {
    parts.push(field2('Mật Khẩu', textInput('pass', it.pass, 'Đủ chữ, số, ký tự đặc biệt, ≥8 ký tự')));
  }

  return `<tr class="border-t bg-red-50"><td colspan="6" class="p-2">
    <div class="text-[11px] font-bold text-red-700 mb-1.5">✏️ Sửa trực tiếp dòng này — hết lỗi sẽ tự chuyển sang "sẵn sàng nhập":</div>
    <div class="flex flex-wrap gap-2">${parts.join('')}</div>
  </td></tr>`;
}

function onUsersImportRowToggle(idxStr) {
  const it = usersImportPreviewItems.find(x => x._idx === Number(idxStr));
  if (it) it.action = it.action === 'add' ? 'skip' : 'add';
}
function onUsersImportRowActionChange(idxStr, value) {
  const it = usersImportPreviewItems.find(x => x._idx === Number(idxStr));
  if (it) it.action = value === 'overwrite' ? 'overwrite' : 'skip';
}

function cancelUsersImport() {
  usersImportPreviewItems = [];
  document.getElementById('uImportPreviewWrap').classList.add('hidden');
  document.getElementById('uImportPreviewBody').innerHTML = '';
}

async function confirmUsersImport() {
  const items = usersImportPreviewItems;
  // !it.errors.length re-check ở ĐÂY (không chỉ dựa vào renderUsersImportPreview() không vẽ checkbox
  // cho dòng lỗi) — phòng vệ bổ sung khớp đúng khuôn confirmPermMatrixImport() (module-admin-permgroups.js,
  // lọc lại `it.diff` thay vì tin thẳng `it.include`): dòng lỗi không có `normalized.dept`/`posType`
  // đầy đủ, lỡ `it.action` bị chỉnh tay qua DevTools thành 'add'/'overwrite' cũng không lọt qua đây.
  const toAdd = items.filter(it => it.action === 'add' && !it.errors.length);
  const toOverwrite = items.filter(it => it.action === 'overwrite' && !it.errors.length);
  if (!toAdd.length && !toOverwrite.length) return alert('Chưa chọn dòng nào để nhập.');
  if (!confirm(`Xác nhận: thêm mới ${toAdd.length} tài khoản + ghi đè thông tin ${toOverwrite.length} tài khoản đã có?`)) return;

  const usersSnapshot = JSON.parse(JSON.stringify(DB.users));
  let addCount = 0, overwriteCount = 0;
  // BUG THẬT đã sửa (trước đây id = Date.now() + Math.random(), số thập phân khiến cspCoerceArg() không
  // ép được sang Number nên nút Sửa/Khoá/Xoá của user tạo qua import Excel không hoạt động) — dùng cùng
  // khuôn số NGUYÊN Date.now() + count như buildNewUserFromState().
  // dept/jobTitle/posType/startDate LẤY TỪ it.normalized (đã đối chiếu danh mục ở validateImportedUserRow(),
  // KHÔNG dùng giá trị thô của file) — mọi dòng vào tới đây (action !== 'skip') chắc chắn errors.length
  // === 0 nên normalized luôn có đủ field hợp lệ, khớp đúng field posType/startDate mà buildNewUserFromState()
  // gán khi tạo user qua form tay (module-admin-submissiongroups.js).
  let noAccessCount = 0;
  toAdd.forEach(({ username, pass, name, email, phone, normalized }) => {
    // Nhóm Phân Quyền (9/2026) — mirror ĐÚNG readUserFormState() (module-admin-submissiongroups.js): có
    // gán nhóm thì perms = nền GỘP của các nhóm (mergeGroupsBasePerms), không có nhóm nào (mảng rỗng,
    // hành vi cũ) thì giữ NGUYÊN defaultNewUserPerms() như trước — import Excel không có form riêng để
    // tuỳ chỉnh thêm quyền lệch khỏi nhóm (permOverrides), nên user tạo qua import luôn đúng 100% quyền
    // của (các) nhóm được gán, không có phần tuỳ biến riêng.
    const groupIds = normalized.groupIds || [];
    const groups = groupIds.map(id => DB.permGroups.find(g => g.id === id)).filter(Boolean);
    const perms = groups.length ? mergeGroupsBasePerms(groups.map(g => g.perms)) : blankFormPerms(); // không gán nhóm thì chưa vào được module nào (v33.27)
    const inGroup = groups.length || DB.permGroups.some(g => userMatchesPermGroupJobTitles({ jobTitle: normalized.jobTitle }, g.jobTitles)); // có nhóm, kể cả tự khớp theo chức danh: đúng 100% quyền của nhóm
    if (!inGroup) noAccessCount++;
    DB.users.push({
      id: Date.now() + addCount,
      username, pass, name, email, phone,
      dept: normalized.dept, jobTitle: normalized.jobTitle || null,
      posType: normalized.posType, startDate: normalized.startDate || '',
      khoiBan: normalized.khoiBan || '',
      groupIds, perms, moduleAccessOptIn: true, permOverrides: inGroup ? null : standalonePermsAsOverrides(perms, true)
    });
    addCount++;
  });
  // Ghi đè: CHỈ họ tên/email/SĐT/phòng ban/chức danh/vị trí/Khối-Ban/ngày vào làm việc — KHÔNG BAO GIỜ
  // đụng username/pass/perms/groupIds của tài khoản đã có (tránh 1 file Excel vô tình/cố ý reset mật
  // khẩu hay quyền hạn người khác).
  toOverwrite.forEach(({ username, name, email, phone, normalized }) => {
    const existing = DB.users.find(u => normalizeVnCompareKey(u.username) === normalizeVnCompareKey(username));
    if (!existing) return;
    existing.name = name; existing.email = email; existing.phone = phone;
    existing.dept = normalized.dept; existing.jobTitle = normalized.jobTitle || null;
    existing.posType = normalized.posType; existing.startDate = normalized.startDate || '';
    existing.khoiBan = normalized.khoiBan || '';
    overwriteCount++;
  });

  const saved = await syncStorage('users', { usersBaseline: usersSnapshot });
  if (!saved) {
    DB.users = usersSnapshot;
    return;
  }
  alert(`✅ Đã thêm mới ${addCount} + ghi đè ${overwriteCount} tài khoản!${noAccessCount ? `\n\n⚠️ ${noAccessCount} tài khoản mới chưa có nhóm phân quyền nên chưa vào được module nào. Gán nhóm hoặc tick Quyền Truy Cập Module cho họ.` : ''}`);
  cancelUsersImport();
  renderUsers();
}

// ===== 🔑 Đặt Lại Mật Khẩu Hàng Loạt: tab con riêng (v33.81), máy chủ đặt mật khẩu (routes/adminExport.js) =====
const UPW_BATCH = 50; // mỗi lần gửi chừng này người, có hiện tiến độ
let upw = { step: 'pick', items: [], results: [], msg: '', owner: '', saved: false };
function renderUserPasswordReset() {
  const box = document.getElementById('upwResetBody'); if (!box) return; if (upw.owner !== (currentUser?.username || '')) return resetUserPasswordReset();
  const table = (head, rows) => `<div class="overflow-x-auto bg-white border rounded"><table class="w-full text-sm"><thead class="bg-gray-100 text-left"><tr>${head.map(t => `<th class="p-2">${t}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`, td = (l) => l.map(t => `<td class="p-2">${t}</td>`).join(''), e = (v) => escapeHtml(v || '') || '—';
  const btn = (op, t, cls) => `<button type="button" data-op="${op}" class="${cls} px-4 py-2 rounded text-sm font-bold">${t}</button>`, plainBtn = 'border border-gray-400 bg-white hover:bg-gray-50', msg = `<p id="upwResetMsg" role="status" class="font-semibold ${upw.msg.startsWith('⛔') ? 'text-red-700' : 'text-gray-900'}">${escapeHtml(upw.msg)}</p>`;
  if (upw.step === 'pick') {
    box.innerHTML = `<h4 class="font-bold text-gray-900">1. Chuẩn bị file Excel</h4><p>Chỉ cần một cột <b>Mã Nhân Viên</b>. Cột <b>Mật Khẩu Mới</b> có thể để trống, hệ thống tự tạo cho mỗi người một mật khẩu tạm khác nhau.</p><p><a href="/api/admin/users/password-reset-template" class="text-blue-700 font-bold underline">⬇️ Tải file mẫu</a></p><h4 class="font-bold text-gray-900">2. Chọn file để xem trước</h4><input id="upwResetFileInput" type="file" accept=".xlsx" aria-label="File Excel mã nhân viên" data-op-change="onUserPasswordResetFileChange" data-arg-event="0" class="text-sm">${msg}`;
  } else if (upw.step === 'running' && !upw.items.length) box.innerHTML = msg; // đang thử lại
  else if (upw.step === 'preview' || upw.step === 'running') {
    const ok = upw.items.filter(x => x.valid), n = ok.filter(x => x.include).length, busy = upw.step === 'running';
    box.innerHTML = `<p class="font-semibold">Đọc được ${upw.items.length} dòng: ${ok.length} dòng hợp lệ${upw.items.length > ok.length ? `, ${upw.items.length - ok.length} dòng bị bỏ qua` : ''}.</p>` + table(['Áp dụng', 'Dòng', 'Mã NV', 'Họ Tên', 'Tên Đăng Nhập', 'Phòng Ban / Siêu Thị', 'Mật Khẩu Mới', 'Kiểm Tra'], upw.items.map((x, i) => `<tr class="border-t ${x.valid ? '' : 'bg-red-50'}">${td([x.valid ? `<input type="checkbox" aria-label="Đặt lại cho ${escapeHtml(x.username)}" data-op-change="toggleUserPasswordResetRow" data-arg0="${i}" data-arg-el="1" ${x.include ? 'checked' : ''} ${busy ? 'disabled' : ''}>` : '', x.row, e(x.code), e(x.name), e(x.username), e(x.dept), !x.valid ? '—' : x.auto ? 'Hệ thống tự tạo' : 'Theo file', x.valid ? `✅ Hợp lệ${x.notes.length ? `<br><span class="text-amber-800 font-semibold">${escapeHtml(x.notes.join('. '))}</span>` : ''}` : `⛔ ${escapeHtml(x.errors.join('; '))}`])}</tr>`).join('')) +
      `<p>Khi xác nhận, các tài khoản được chọn bị đăng xuất khỏi mọi máy và phải tự đổi mật khẩu ở lần đăng nhập tới.</p>${msg}<div class="flex flex-wrap gap-2">${busy ? '' : `${ok.length ? btn('confirmUserPasswordReset', `Đặt lại mật khẩu cho ${n} người`, `bg-amber-700 hover:bg-amber-800 text-white ${n ? '' : 'opacity-50'}`).replace('<button', n ? '<button' : '<button disabled') : ''}${btn('restartUserPasswordReset', 'Chọn file khác', plainBtn)}`}</div>`;
  } else {
    const ok = upw.results.filter(r => r.ok), bad = upw.results.filter(r => !r.ok), auto = ok.some(r => r.pass);
    box.innerHTML = `<div class="border rounded p-3 ${bad.length ? 'border-amber-600 bg-amber-50' : 'border-green-600 bg-green-50'}"><p class="font-bold">${ok.length ? `✅ Đã đặt lại mật khẩu cho ${ok.length} người.` : '⛔ Chưa đặt lại được cho ai.'}${bad.length ? ` Còn ${bad.length} người chưa đặt được, xem lý do bên dưới.` : ''}</p>${auto ? `<p class="mt-1">Tải ngay danh sách mật khẩu tạm để gửi cho từng người. Tải lại trang hoặc đăng xuất rồi thì không xem lại được, vì hệ thống không lưu mật khẩu.</p><div class="mt-3">${btn('downloadUserPasswordResetResult', '📥 Tải danh sách mật khẩu tạm (Excel)', 'bg-blue-700 hover:bg-blue-800 text-white')}</div>` : ''}</div>${msg}` +
      table(['Mã NV', 'Họ Tên', 'Tên Đăng Nhập', 'Phòng Ban / Siêu Thị', 'Mật Khẩu Tạm'], upw.results.map(r => `<tr class="border-t ${r.ok ? '' : 'bg-red-50'}">${td([e(r.code), e(r.name), e(r.username), e(r.dept), r.ok ? (r.pass ? `<span class="font-mono">${escapeHtml(r.pass)}</span>` : '(theo file)') : `⛔ ${escapeHtml(r.error)}`])}</tr>`).join('')) + `<div class="flex flex-wrap gap-2">${bad.length ? btn('retryUserPasswordReset', `Thử lại ${bad.length} người chưa đặt được`, 'bg-amber-700 hover:bg-amber-800 text-white') : ''}${btn('restartUserPasswordReset', 'Đặt lại cho file khác', plainBtn)}</div>`;
  }
}
// Xoá mật khẩu tạm khỏi trang: gọi cả khi đăng xuất (core.js).
function resetUserPasswordReset() { upw = { step: 'pick', items: [], results: [], msg: '', owner: currentUser?.username || '', saved: false }; renderUserPasswordReset(); }
function restartUserPasswordReset() {
  if (upw.step === 'running') return;
  if (upwUnsaved() && !confirm('Bạn chưa tải danh sách mật khẩu tạm. Bỏ qua thì không xem lại được. Tiếp tục?')) return;
  resetUserPasswordReset();
}
async function onUserPasswordResetFileChange(evt) {
  const file = evt.target.files[0], who = currentUser?.username; if (!file) return;
  document.getElementById('upwResetMsg').textContent = '⏳ Đang đọc file...'; const form = new FormData(); form.append('file', file);
  try {
    const res = await fetch('/api/admin/users/password-reset-parse-import', { method: 'POST', body: form }); if (res.status === 401) return handleSessionExpired();
    const body = await res.json().catch(() => ({})); if (!res.ok) throw new Error(body.error || 'Không đọc được file Excel'); if (currentUser?.username !== who) return;
    // Quản trị viên, người đã nghỉ việc không chọn sẵn: phải tự tick để khỏi đặt lại nhầm.
    upw = { step: 'preview', items: body.items.map(x => ({ ...x, include: x.valid && !x.notes.some(n => ['Quản trị viên', 'Hồ sơ đã nghỉ việc'].includes(n)) })), results: [], msg: '', owner: who, saved: false };
  } catch (err) { if (currentUser?.username !== who) return; upw.step = 'pick'; upw.msg = `⛔ ${err.message}`; }
  renderUserPasswordReset();
}
function toggleUserPasswordResetRow(i, el) { // chỉ sửa nút, không vẽ lại cả nghìn dòng
  upw.items[Number(i)].include = !!el.checked; const n = upw.items.filter(x => x.valid && x.include).length, b = document.querySelector('#upwResetBody [data-op="confirmUserPasswordReset"]'); b.textContent = `Đặt lại mật khẩu cho ${n} người`; b.disabled = !n; b.classList.toggle('opacity-50', !n);
}
function confirmUserPasswordReset() {
  const list = upw.items.filter(x => x.valid && x.include), admins = list.filter(x => x.notes.includes('Quản trị viên')).map(x => x.username); if (upw.step !== 'preview' || !list.length) return;
  if (!confirm(`Đặt lại mật khẩu cho ${list.length} người? Những người này bị đăng xuất khỏi mọi máy và phải đổi mật khẩu ở lần đăng nhập tới.${admins.length ? `\n\nTrong đó có quản trị viên: ${admins.join(', ')}` : ''}`)) return;
  return runUserPasswordReset(list, []);
}
// Chỉ làm những người chưa đặt được, mật khẩu tạm của người đã xong giữ nguyên.
function retryUserPasswordReset() { if (upw.step === 'done') return runUserPasswordReset(upw.results.filter(r => !r.ok), upw.results.filter(r => r.ok)); }
async function runUserPasswordReset(list, kept) {
  const run = { step: 'running', items: upw.items, total: list.length, results: kept, msg: '', owner: currentUser.username, saved: false }, results = [...kept]; upw = run; let stop = '';
  const info = ({ code, name, username, dept, given, pass, auto, ok }) => ({ code, name, username, dept, given: ok === undefined ? (auto ? '' : pass) : given }), gone = () => upw !== run || currentUser?.username !== run.owner; // given: mật khẩu trong file, để thử lại đúng như file
  for (let i = 0; i < list.length; i += UPW_BATCH) {
    const part = list.slice(i, i + UPW_BATCH).map(info), fail = (error) => part.forEach(x => results.push({ ...x, ok: false, error }));
    if (stop) { fail(`Chưa đặt: ${stop}`); continue; }
    run.msg = `⏳ Đang đặt lại ${i} / ${list.length} người. Vui lòng không đóng trang.`; renderUserPasswordReset();
    let status = 0;
    try {
      const res = await fetch('/api/admin/users/password-reset-apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: part.map(x => ({ username: x.username, pass: x.given })) }) }); status = res.status;
      const body = await res.json().catch(() => ({})); if (gone()) return; // đã đăng xuất
      if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
      const by = new Map(body.results.map(r => [r.username, r])); part.forEach(x => results.push({ ...x, ...(by.get(x.username) || { ok: false, error: 'Tài khoản đã đổi tên' }) }));
    } catch (err) { if (gone()) return; stop = err.message; fail(status >= 400 && status < 500 ? `Chưa đặt: ${stop}` : `Chưa rõ đã đặt hay chưa (${stop}). Bấm Thử lại để đặt mật khẩu mới`); }
  }
  const done = new Set(results.filter(r => r.ok).map(r => r.username)); DB.users.forEach(u => { if (done.has(u.username)) u.mustChangePassword = true; });
  upw = { ...run, step: 'done', items: [], results }; upw.msg = ''; renderUserPasswordReset(); renderUsers();
}
const upwUnsaved = () => upw.step === 'running' || (upw.step === 'done' && !upw.saved && upw.results.some(r => r.pass));
window.addEventListener('beforeunload', (e) => { if (currentUser && upwUnsaved()) { e.preventDefault(); e.returnValue = ''; } }); // chưa tải danh sách mà đóng trang thì hỏi lại
async function downloadUserPasswordResetResult() {
  const shown = upw, rows = upw.results.map(r => ({ code: r.code, name: r.name, username: r.username, dept: r.dept, pass: r.ok ? r.pass || '(theo file)' : '', note: r.ok ? '' : r.error }));
  if (await downloadXlsxFromServer('MatKhauTam.xlsx', 'MatKhauTam', [{ header: 'Mã NV', key: 'code', width: 12 }, { header: 'Họ Tên', key: 'name', width: 28 }, { header: 'Tên Đăng Nhập', key: 'username', width: 18 }, { header: 'Phòng Ban / Siêu Thị', key: 'dept', width: 30 }, { header: 'Mật Khẩu Tạm', key: 'pass', width: 18 }, { header: 'Ghi Chú', key: 'note', width: 50 }], rows) === true) shown.saved = true;
}

