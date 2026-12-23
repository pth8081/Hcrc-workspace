// ==========================================
// MODULE BIÊN BẢN HỌP (MEETING MINUTES MODULE)
// ==========================================

// "Thu gọn form nhập" (10/2026) — #minutesForm ẩn mặc định mỗi lần vào tab (xem nhánh tabName==='minutes'
// ở switchTab(), core.js — quyền hiện nút/ẩn form vẫn gác bởi canCreateMeetingMinutes(), KHÔNG đổi hàm
// đó), mở qua nút "+ Lập Biên Bản Mới" (btnMinutesFormNew, chỉ người có quyền mới thấy) hoặc qua
// openEditMeetingMinutes() bên dưới (mở lại CHÍNH form này để Sửa). Đóng qua nút "✕ Thu Gọn" trong form
// — gọi luôn resetMeetingMinutesForm() để thoát hẳn chế độ Sửa (nếu có), tránh giữ editingMinutesId dở
// dang trong lúc form đang ẩn (2 bảng con "Thành Phần Tham Dự"/"Ý Kiến Chỉ Đạo" không có hàng mặc định —
// hành vi gốc vốn đã vậy, chỉ render khi có hàng thêm/sửa/reset, không phải lỗi mới do đổi ẩn/hiện này).
// "YYYY-MM-DDTHH:mm" (định dạng lưu/trường m.time cũ) -> {date:"YYYY-MM-DD", time:"HH:mm"}, điền vào 2
// input #minutesDate/#minutesTimeOfDay tách riêng (xem chú thích đầy đủ ở <input id="minutesDate">,
// minutesSection.html). Trả {date:'', time:''} nếu chuỗi rỗng/không đúng khuôn.
function splitMinutesDateTime(iso) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(iso || ''));
  return m ? { date: m[1], time: m[2] } : { date: '', time: '' };
}
function setMinutesDateTimeInputs(iso) {
  const { date, time } = splitMinutesDateTime(iso);
  document.getElementById('minutesDate').value = date;
  document.getElementById('minutesTimeOfDay').value = time;
}
// Ngược lại: đọc 2 input ghép về đúng khuôn "YYYY-MM-DDTHH:mm" để lưu vào m.time (giữ nguyên định dạng
// cũ cho mọi chỗ đọc lại m.time hiện có — hiển thị danh sách/PDF, không cần sửa gì thêm).
function readMinutesDateTimeInputs() {
  const date = document.getElementById('minutesDate').value;
  const time = document.getElementById('minutesTimeOfDay').value;
  return (date && time) ? `${date}T${time}` : '';
}

// ---- Khung soạn thảo "Nội Dung Trao Đổi / Kết Luận" contenteditable có định dạng (11/2026) — TÁI DÙNG
// ĐÚNG cơ chế initInternalContentEditor()/internalEditorExec()/getInternalEditorHtml() đã có cho Nhịp
// Sống HCRC (module-internalcomms-nhipsong.js), chỉ đổi tên hàm/id + mở rộng từ 2 nút lên 6 nút phù hợp
// văn bản chính thức hơn (Đậm/Nghiêng/Gạch chân/2 kiểu Danh sách/Xoá định dạng). Xem chú thích đầy đủ tại
// <div id="minutesContent">, minutesSection.html. ----
let minutesEditorSavedRange = null;
function initMinutesContentEditor() {
  const ed = document.getElementById('minutesContent');
  if (!ed || ed.dataset.editorReady === '1') return;
  ed.dataset.editorReady = '1';
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (_) { /* không hỗ trợ -> bỏ qua */ }
  ed.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData)?.getData('text/plain') || '';
    document.execCommand('insertText', false, text);
  });
  document.addEventListener('selectionchange', () => {
    const sel = document.getSelection();
    if (sel && sel.rangeCount && ed.contains(sel.anchorNode)) minutesEditorSavedRange = sel.getRangeAt(0).cloneRange();
  });
}

function minutesEditorExec(cmd) {
  if (!['bold', 'italic', 'underline', 'insertUnorderedList', 'insertOrderedList', 'removeFormat'].includes(cmd)) return;
  const ed = document.getElementById('minutesContent');
  if (!ed) return;
  ed.focus();
  if (minutesEditorSavedRange && ed.contains(minutesEditorSavedRange.startContainer)) {
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(minutesEditorSavedRange);
  }
  document.execCommand(cmd, false, null);
}

function getMinutesEditorHtml() {
  const ed = document.getElementById('minutesContent');
  if (!ed) return '';
  const text = (ed.textContent || '').replace(/ /g, ' ').trim();
  return text ? ed.innerHTML.trim() : '';
}

// Lọc HTML trước khi gán lại vào innerHTML (lớp phòng thủ thứ 2 — server đã sanitize allowlist ở
// normalizeMeetingMinutesContent(), lib/createValidation.js) — tái dùng ĐÚNG thư viện DOMPurify tự lưu đã
// dùng cho Nhịp Sống HCRC (loadVendorScript(), core.js), chỉ khác allowlist thêm thẻ <u>.
async function sanitizeMinutesRichHtml(html) {
  await loadVendorScript('/vendor/dompurify/purify.min.js');
  return DOMPurify.sanitize(String(html || ''), { ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'br', 'p'], ALLOWED_ATTR: [] });
}

// m=null (biên bản mới) -> xoá trắng khung soạn. m có content: biên bản MỚI (contentFormat='html') ->
// lọc DOMPurify rồi gán innerHTML; biên bản CŨ (văn bản thuần, không có contentFormat) -> gán qua
// innerText để trình duyệt tự đổi xuống dòng thành <br>, giữ đúng tinh thần bản gốc khi mở lại Sửa.
async function setMinutesEditorContent(m) {
  const ed = document.getElementById('minutesContent');
  if (!ed) return;
  if (!m || !m.content) { ed.innerHTML = ''; return; }
  if (m.contentFormat === 'html') {
    try { ed.innerHTML = await sanitizeMinutesRichHtml(m.content); } catch (_) { ed.textContent = m.content; }
  } else {
    ed.innerText = m.content;
  }
}

function openMinutesForm() {
  document.getElementById('minutesForm').classList.remove('hidden');
  initMinutesContentEditor();
}
function closeMinutesForm() {
  resetMeetingMinutesForm();
  document.getElementById('minutesForm').classList.add('hidden');
}

function onMinutesFilterChange() {
  resetListPage('minutes');
  renderMeetingMinutes();
}
function resetMinutesFilters() {
  document.getElementById('filterTopicMinutes').value = '';
  document.getElementById('filterFromDateMinutes').value = '';
  document.getElementById('filterToDateMinutes').value = '';
  document.getElementById('filterKeywordMinutes').value = '';
  resetListPage('minutes');
  renderMeetingMinutes();
}

function populateMinutesLinkSelect() {
  const sel = document.getElementById('minutesLinkedMeeting');
  if (!sel) return;
  const current = sel.value;
  const visible = DB.meetings.filter(m => m.status !== 'CANCELLED');
  sel.innerHTML = '<option value="">-- Không liên kết --</option>' +
    visible.map(m => `<option value="${m.id}">${escapeHtml(m.code)} - ${escapeHtml(m.title)}</option>`).join('');
  sel.value = current;
}

// Chọn 1 lịch đặt phòng họp đã có -> tự điền sẵn thông tin cơ bản, đỡ phải nhập lại (vẫn sửa được).
function onMinutesLinkedMeetingChange() {
  const id = document.getElementById('minutesLinkedMeeting').value;
  if (!id) return;
  const m = DB.meetings.find(x => x.id === parseInt(id, 10));
  if (!m) return;
  document.getElementById('minutesTitle').value = m.title;
  setMinutesDateTimeInputs(m.startTime);
  document.getElementById('minutesLocation').value = m.room || '';
}

// --- Bảng "Thành phần tham dự" nhập theo hàng ngang: Tài khoản / Họ tên / Chức danh / Phòng / SĐT /
// Email. Cột "Tài khoản" = Có: gõ tên gợi ý đúng tài khoản hệ thống (kèm phòng ban để phân biệt người
// trùng tên) — chọn xong tự điền Chức danh/Phòng/SĐT/Email từ hệ thống (vẫn sửa tay lại được), đồng
// thời lưu liên kết `username` chính xác (không dò tên mơ hồ nữa ở chỗ dùng — xem resolveDirectiveAttendee()).
// = Không: nhập tự do hoàn toàn, không tìm/khớp tài khoản hệ thống nào. ---
function addAttendeeRow() {
  minutesAttendeesRows.push({ id: genAttendeeId(), hasAccount: 'NO', username: null, name: '', title: '', dept: '', phone: '', email: '' });
  renderAttendeesTable();
  renderMinutesDirectivesTable();
}

// ==========================================
// MẪU DANH SÁCH THAM GIA THEO LOẠI CUỘC HỌP — dùng chung cho cả công ty (bất kỳ ai có quyền tạo
// Biên bản họp đều tạo/sửa/xóa được), để khi lập biên bản không phải nhập lại thành phần tham dự cho
// những cuộc họp lặp lại định kỳ (VD "Họp giao ban tuần"). Áp dụng mẫu chỉ ĐIỀN SẴN, KHÔNG khóa —
// vẫn sửa/thêm/bớt người tham dự bình thường sau khi áp dụng.
// ==========================================
function renderMeetingAttendeeTemplateSelect() {
  const sel = document.getElementById('minutesAttendeeTemplateSelect');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">-- Chọn mẫu đã lưu --</option>' +
    DB.meetingAttendeeTemplates.map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)} (${t.attendees.length} người)</option>`).join('');
  if (DB.meetingAttendeeTemplates.some(t => t.id === current)) sel.value = current;
}

// Wrapper CSP data-op — nút "Áp Dụng" gọi applyMeetingAttendeeTemplate() với arg là
// document.getElementById('minutesAttendeeTemplateSelect').value (biểu thức đọc trực tiếp DOM, không
// phải this/this.value/literal) nên không map được vào 1 data-argN — đọc lại select trong wrapper.
function applyMeetingAttendeeTemplateFromSelect() {
  applyMeetingAttendeeTemplate(document.getElementById('minutesAttendeeTemplateSelect').value);
}

function applyMeetingAttendeeTemplate(templateId) {
  if (!templateId) return alert('⛔ Vui lòng chọn 1 mẫu ở danh sách trước khi Áp Dụng!');
  const tpl = DB.meetingAttendeeTemplates.find(t => t.id === templateId);
  if (!tpl) return;

  if (minutesAttendeesRows.some(a => (a.name || '').trim())) {
    if (!confirm(`Áp dụng mẫu "${tpl.name}" sẽ THAY THẾ danh sách người tham dự hiện tại. Tiếp tục?`)) return;
  }

  minutesAttendeesRows = tpl.attendees.map(a => ({ ...a, id: genAttendeeId() }));
  // Áp mẫu sinh id MỚI hoàn toàn cho mọi người tham dự (kể cả trùng tên với người cũ) -> mọi dòng Ý
  // kiến chỉ đạo đang trỏ theo id cũ (assignedToAttendeeId/collaboratorAttendeeIds) chắc chắn không
  // còn khớp với ai trong danh sách mới, phải gỡ hết để tránh dòng nào đó bị coi như "đã gán người
  // thực hiện" trong khi người đó đã không còn xuất hiện ở Thành phần tham dự nữa.
  minutesDirectives.forEach(d => {
    d.assignedToAttendeeId = '';
    d.collaboratorAttendeeIds = [];
  });
  renderAttendeesTable();
  renderMinutesDirectivesTable();
}

async function saveMeetingAttendeeTemplate() {
  const validAttendees = minutesAttendeesRows.filter(a => (a.name || '').trim());
  if (validAttendees.length === 0) return alert('⛔ Danh sách người tham dự đang trống, chưa có gì để lưu thành mẫu!');

  const name = prompt('Nhập tên mẫu danh sách tham gia (VD: Họp giao ban tuần):');
  if (!name || !name.trim()) return;
  const trimmedName = name.trim();

  const prevTemplates = DB.meetingAttendeeTemplates.map(t => ({ ...t, attendees: [...t.attendees] }));
  // Lưu snapshot KHÔNG kèm id (sẽ sinh id mới mỗi lần áp dụng, tránh trùng id với biên bản khác).
  const attendeesSnapshot = validAttendees.map(({ id, ...rest }) => ({ ...rest }));
  const existing = DB.meetingAttendeeTemplates.find(t => t.name.toLowerCase() === trimmedName.toLowerCase());
  if (existing) {
    if (!confirm(`Đã có mẫu tên "${trimmedName}" (${existing.attendees.length} người). Ghi đè bằng danh sách hiện tại (${attendeesSnapshot.length} người)?`)) return;
    existing.attendees = attendeesSnapshot;
  } else {
    DB.meetingAttendeeTemplates.push({ id: 'mtpl_' + Date.now(), name: trimmedName, attendees: attendeesSnapshot });
  }

  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả, prevTemplates đã chụp sẵn.
  const saved = await syncStorage('meetingAttendeeTemplates', { baseline: prevTemplates });
  if (!saved) { DB.meetingAttendeeTemplates = prevTemplates; return; }
  renderMeetingAttendeeTemplateSelect();
  logSystemAction('MEETING_MINUTES', 'SAVE_ATTENDEE_TEMPLATE', `Lưu mẫu danh sách tham gia [${trimmedName}] (${attendeesSnapshot.length} người)`, 'SUCCESS', trimmedName);
  alert(`✅ Đã lưu mẫu "${trimmedName}"!`);
}

async function deleteMeetingAttendeeTemplate() {
  const sel = document.getElementById('minutesAttendeeTemplateSelect');
  const templateId = sel ? sel.value : '';
  if (!templateId) return alert('⛔ Vui lòng chọn 1 mẫu ở danh sách để xóa!');
  const tpl = DB.meetingAttendeeTemplates.find(t => t.id === templateId);
  if (!tpl) return;
  if (!confirm(`Bạn có chắc chắn muốn xóa mẫu "${tpl.name}"?`)) return;

  const prevTemplates = DB.meetingAttendeeTemplates.map(t => ({ ...t }));
  DB.meetingAttendeeTemplates = DB.meetingAttendeeTemplates.filter(t => t.id !== templateId);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('meetingAttendeeTemplates', { baseline: prevTemplates });
  if (!saved) { DB.meetingAttendeeTemplates = prevTemplates; return; }
  renderMeetingAttendeeTemplateSelect();
  logSystemAction('MEETING_MINUTES', 'DELETE_ATTENDEE_TEMPLATE', `Xóa mẫu danh sách tham gia [${tpl.name}]`, 'SUCCESS', tpl.name);
}

// ==========================================
// MODAL QUẢN LÝ MẪU DANH SÁCH THAM DỰ — soạn/sửa mẫu ĐỘC LẬP với biên bản đang mở. Dùng state riêng
// (tplEditRows/tplEditingId) — KHÔNG đụng tới minutesAttendeesRows của form Biên bản họp thật, nên mở
// modal này giữa chừng lúc đang soạn dở 1 biên bản KHÔNG làm mất dữ liệu đang nhập dở ở form đó.
// ==========================================
let tplEditRows = [];
let tplEditingId = null; // null = đang tạo mẫu mới, khác null = đang sửa mẫu có id này

function openAttendeeTemplateManagerModal() {
  populateSystemUsersDatalist();
  showAttendeeTemplateListView();
  document.getElementById('attendeeTemplateManagerModal').classList.remove('hidden');
}

function closeAttendeeTemplateManagerModal() {
  document.getElementById('attendeeTemplateManagerModal').classList.add('hidden');
}

function showAttendeeTemplateListView() {
  document.getElementById('attendeeTplManagerListView').classList.remove('hidden');
  document.getElementById('attendeeTplManagerEditView').classList.add('hidden');
  document.getElementById('attendeeTplManagerBackBtn').classList.add('hidden');
  document.getElementById('attendeeTplManagerSaveBtn').classList.add('hidden');
  renderAttendeeTemplateManagerList();
}

function renderAttendeeTemplateManagerList() {
  const box = document.getElementById('attendeeTplManagerListBody');
  if (!box) return;
  if (DB.meetingAttendeeTemplates.length === 0) {
    box.innerHTML = '<p class="text-gray-400 italic text-center py-4">Chưa có mẫu nào — bấm "➕ Tạo Mẫu Mới" để soạn mẫu đầu tiên.</p>';
    return;
  }
  box.innerHTML = DB.meetingAttendeeTemplates.map(t => `
    <div class="flex items-center justify-between border rounded p-2 bg-slate-50">
      <div>
        <div class="font-semibold text-gray-800">${escapeHtml(t.name)}</div>
        <div class="text-[11px] text-gray-500">${t.attendees.length} người</div>
      </div>
      <div class="flex gap-1.5">
        <button type="button" data-op="openAttendeeTemplateEditor" data-arg0="${escapeHtml(t.id)}" class="bg-amber-500 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-amber-600">✏️ Sửa</button>
        <button type="button" data-op="deleteAttendeeTemplateFromManager" data-arg0="${escapeHtml(t.id)}" class="bg-red-500 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-red-600">🗑️ Xoá</button>
      </div>
    </div>
  `).join('');
}

// templateId null -> soạn mẫu mới (bảng trống); có id -> đổ sẵn dữ liệu mẫu đó vào bảng để sửa.
function openAttendeeTemplateEditor(templateId) {
  if (templateId) {
    const tpl = DB.meetingAttendeeTemplates.find(t => t.id === templateId);
    if (!tpl) return;
    tplEditingId = tpl.id;
    tplEditRows = tpl.attendees.map(a => ({ ...a, id: genAttendeeId() }));
    document.getElementById('tplEditName').value = tpl.name;
  } else {
    tplEditingId = null;
    tplEditRows = [];
    document.getElementById('tplEditName').value = '';
  }

  document.getElementById('attendeeTplManagerListView').classList.add('hidden');
  document.getElementById('attendeeTplManagerEditView').classList.remove('hidden');
  document.getElementById('attendeeTplManagerBackBtn').classList.remove('hidden');
  document.getElementById('attendeeTplManagerSaveBtn').classList.remove('hidden');
  renderTplEditRowsTable();
}

function backToAttendeeTemplateList() {
  showAttendeeTemplateListView();
}

function addTplEditRow() {
  tplEditRows.push({ id: genAttendeeId(), hasAccount: 'NO', username: null, name: '', title: '', dept: '', phone: '', email: '' });
  renderTplEditRowsTable();
}

function removeTplEditRow(idx) {
  tplEditRows.splice(idx, 1);
  renderTplEditRowsTable();
}

function updateTplEditField(idx, field, value) {
  if (!tplEditRows[idx]) return;
  tplEditRows[idx][field] = value;
}
// updateTplRowNameOnInput(idx, value) — BUG THẬT ĐÃ VÁ (10/2026, người dùng báo cáo trực tiếp kèm ảnh
// chụp màn hình): ô "Họ Và Tên" ở bảng Mẫu Danh Sách Tham Dự gắn CẢ data-op-input LẪN data-op-change
// trên CÙNG 1 <input> để vừa cập nhật tên khi gõ (mỗi phím) vừa thử dò tài khoản hệ thống khi rời ô —
// nhưng cspCollectArgs()/cspReadArgSlot() (core.js) đọc tham số theo `el.dataset` CHUNG cho CẢ phần tử,
// không phân biệt được data-arg-value THUỘC data-op-input hay data-op-change. Khi trình duyệt phân tích
// HTML, thuộc tính TRÙNG TÊN xuất hiện 2 lần (VD `data-arg-value="2" ... data-arg-value="1"`) chỉ giữ
// lại giá trị ĐẦU TIÊN — nên cả 2 sự kiện input/change đều nhận ĐÚNG 1 bộ tham số giống hệt nhau, lẫn
// luôn giá trị `data-arg1="name"` (vốn chỉ dành cho updateTplEditField) sang thành đối số cho
// resolveTplRowAccountInput() — khiến hàm đó luôn nhận rawValue = chuỗi "name" (chữ, không phải văn bản
// người dùng chọn), ghi đè lại a.name = "name" ngay sau khi vừa chọn đúng gợi ý. Sửa bằng cách KHÔNG
// còn dùng data-arg1="name" nữa (loại bỏ hẳn tham số field khỏi phần khai báo HTML) — hàm nhỏ này cố
// định field='name' ngay trong JS, để cả 2 khai báo data-op-input/data-op-change trên input đó dùng
// CHUNG đúng 1 hình dạng tham số (idx, value) — không còn gì để đè lẫn nhau nữa dù dataset có bị gộp.
function updateTplRowNameOnInput(idx, value) {
  updateTplEditField(idx, 'name', value);
}

// Khớp đúng applyAttendeeSystemUser()/toggleAttendeeHasAccount()/resolveAttendeeAccountInput() ở bảng
// Thành phần tham dự thật — chỉ khác thao tác trên tplEditRows/renderTplEditRowsTable() thay vì
// minutesAttendeesRows/renderAttendeesTable(), và không có bảng Ý kiến chỉ đạo nào cần làm mới theo.
// LỖI ĐÃ VÁ (11/2026, phát hiện qua rà soát chuyên sâu — bản sao chưa vá của applyAttendeeSystemUser()
// ở trên, cùng 1 gốc rễ): đang liên kết 1 tài khoản rồi đổi Họ Và Tên sang tài khoản KHÁC — "chỉ điền
// khi trống" khiến Chức Danh/Phòng/SĐT/Email vẫn giữ nguyên của người CŨ (đã tự điền từ lần liên kết
// trước nên không còn "trống"). switchingAccount = true khi dòng này TRƯỚC ĐÓ đã liên kết 1 username
// KHÁC — lúc đó ghi đè LUÔN theo tài khoản mới; lần đầu liên kết (a.username đang null) vẫn giữ nguyên
// hành vi cũ (ưu tiên dữ liệu đã nhập tay riêng cho mẫu này).
function applyTplRowSystemUser(idx, user) {
  const a = tplEditRows[idx];
  if (!a) return;
  const switchingAccount = !!a.username && a.username !== user.username;
  a.username = user.username;
  a.name = user.name;
  a.title = (switchingAccount ? '' : a.title) || user.jobTitle || '';
  a.dept = (switchingAccount ? '' : a.dept) || user.dept || '';
  a.phone = (switchingAccount ? '' : a.phone) || user.phone || '';
  a.email = (switchingAccount ? '' : a.email) || user.email || '';
}

function toggleTplRowHasAccount(idx, value) {
  const a = tplEditRows[idx];
  if (!a) return;
  a.hasAccount = value;
  if (value === 'NO') {
    a.username = null;
  } else {
    const matches = DB.users.filter(u => (u.name || '').trim().toLowerCase() === (a.name || '').trim().toLowerCase());
    if (matches.length === 1) applyTplRowSystemUser(idx, matches[0]);
  }
  renderTplEditRowsTable();
}

function resolveTplRowAccountInput(idx, rawValue) {
  const a = tplEditRows[idx];
  if (!a) return;
  const m = rawValue.match(/^(.*) — .*\(([^()]+)\)$/);
  const user = m ? DB.users.find(u => u.username === m[2].trim()) : null;
  if (user) {
    applyTplRowSystemUser(idx, user);
  } else {
    a.name = rawValue;
    a.username = null;
  }
  renderTplEditRowsTable();
}

function renderTplEditRowsTable() {
  const tbody = document.getElementById('tplEditRowsTableBody');
  if (!tbody) return;

  tbody.innerHTML = tplEditRows.map((a, idx) => {
    const hasAccount = a.hasAccount === 'YES';
    const nameCell = hasAccount
      ? `<input value="${escapeHtml(a.name)}" data-sdd-list="systemUsersDatalist" autocomplete="off" data-op-input="updateTplRowNameOnInput" data-op-change="resolveTplRowAccountInput" data-arg0="${idx}" data-arg-value="1" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Gõ để tìm tài khoản hệ thống...">
         ${a.username ? `<div class="text-[10px] text-emerald-700 mt-0.5">✓ Đã liên kết tài khoản: ${escapeHtml(a.username)}</div>` : '<div class="text-[10px] text-amber-600 mt-0.5">Chưa liên kết — chọn từ gợi ý</div>'}`
      : `<input value="${escapeHtml(a.name)}" data-op-input="updateTplEditField" data-arg0="${idx}" data-arg1="name" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Họ và tên">`;
    return `
    <tr>
      <td class="border p-1 text-center">${idx + 1}</td>
      <td class="border p-1">
        <select data-op-change="toggleTplRowHasAccount" data-arg0="${idx}" data-arg-value="1" class="w-full border-0 p-0.5 text-xs bg-white focus:outline-none">
          <option value="NO" ${!hasAccount ? 'selected' : ''}>Không</option>
          <option value="YES" ${hasAccount ? 'selected' : ''}>Có</option>
        </select>
      </td>
      <td class="border p-1">${nameCell}</td>
      <td class="border p-1"><input value="${escapeHtml(a.title)}" data-op-input="updateTplEditField" data-arg0="${idx}" data-arg1="title" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Chức danh"></td>
      <td class="border p-1"><input value="${escapeHtml(a.dept)}" data-op-input="updateTplEditField" data-arg0="${idx}" data-arg1="dept" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Phòng"></td>
      <td class="border p-1"><input value="${escapeHtml(a.phone)}" data-op-input="updateTplEditField" data-arg0="${idx}" data-arg1="phone" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="SĐT"></td>
      <td class="border p-1"><input type="email" value="${escapeHtml(a.email || '')}" data-op-input="updateTplEditField" data-arg0="${idx}" data-arg1="email" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="email@company.com"></td>
      <td class="border p-1 text-center"><button type="button" data-op="removeTplEditRow" data-arg0="${idx}" class="text-red-600 font-bold hover:text-red-800" title="Xoá dòng">✕</button></td>
    </tr>
  `;
  }).join('');
}

async function saveAttendeeTemplateFromEditor() {
  const name = document.getElementById('tplEditName').value.trim();
  if (!name) return alert('⛔ Vui lòng nhập tên mẫu!');

  const validAttendees = tplEditRows.filter(a => (a.name || '').trim());
  if (validAttendees.length === 0) return alert('⛔ Chưa có người tham dự nào trong mẫu — vui lòng thêm ít nhất 1 người!');

  const duplicate = DB.meetingAttendeeTemplates.find(t =>
    t.name.toLowerCase() === name.toLowerCase() && t.id !== tplEditingId);
  if (duplicate) return alert(`⛔ Đã có mẫu khác tên "${name}" — vui lòng đặt tên khác!`);

  const attendeesSnapshot = validAttendees.map(({ id, ...rest }) => ({ ...rest }));
  const prevTemplates = DB.meetingAttendeeTemplates.map(t => ({ ...t, attendees: [...t.attendees] }));

  if (tplEditingId) {
    const tpl = DB.meetingAttendeeTemplates.find(t => t.id === tplEditingId);
    if (tpl) { tpl.name = name; tpl.attendees = attendeesSnapshot; }
  } else {
    DB.meetingAttendeeTemplates.push({ id: 'mtpl_' + Date.now(), name, attendees: attendeesSnapshot });
  }

  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('meetingAttendeeTemplates', { baseline: prevTemplates });
  if (!saved) { DB.meetingAttendeeTemplates = prevTemplates; return; }
  renderMeetingAttendeeTemplateSelect();
  logSystemAction('MEETING_MINUTES', tplEditingId ? 'EDIT_ATTENDEE_TEMPLATE' : 'SAVE_ATTENDEE_TEMPLATE',
    `${tplEditingId ? 'Sửa' : 'Tạo'} mẫu danh sách tham gia [${name}] (${attendeesSnapshot.length} người)`, 'SUCCESS', name);
  alert(`✅ Đã lưu mẫu "${name}"!`);
  showAttendeeTemplateListView();
}

async function deleteAttendeeTemplateFromManager(templateId) {
  const tpl = DB.meetingAttendeeTemplates.find(t => t.id === templateId);
  if (!tpl) return;
  if (!confirm(`Bạn có chắc chắn muốn xóa mẫu "${tpl.name}"?`)) return;

  const prevTemplates = DB.meetingAttendeeTemplates.map(t => ({ ...t }));
  DB.meetingAttendeeTemplates = DB.meetingAttendeeTemplates.filter(t => t.id !== templateId);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('meetingAttendeeTemplates', { baseline: prevTemplates });
  if (!saved) { DB.meetingAttendeeTemplates = prevTemplates; return; }
  renderMeetingAttendeeTemplateSelect();
  logSystemAction('MEETING_MINUTES', 'DELETE_ATTENDEE_TEMPLATE', `Xóa mẫu danh sách tham gia [${tpl.name}]`, 'SUCCESS', tpl.name);
  renderAttendeeTemplateManagerList();
}

function removeAttendeeRow(idx) {
  const removed = minutesAttendeesRows[idx];
  minutesAttendeesRows.splice(idx, 1);
  // Bỏ người tham dự khỏi danh sách thì các dòng Ý kiến chỉ đạo đang trỏ tới người đó (người thực hiện
  // hoặc người phối hợp) phải được gỡ theo — nếu không, id tham chiếu sẽ trỏ tới 1 người KHÔNG còn
  // trong Thành phần tham dự (không hiện tên ở đâu cả) nhưng directive vẫn coi như "đã gán người thực
  // hiện" (assignedToAttendeeId khác rỗng) -> nút "Giao việc" tưởng đã đủ điều kiện, giao việc ra Task
  // với assignedTo rỗng/không xác định.
  if (removed && removed.id) {
    minutesDirectives.forEach(d => {
      if (String(d.assignedToAttendeeId) === String(removed.id)) d.assignedToAttendeeId = '';
      if (Array.isArray(d.collaboratorAttendeeIds)) {
        d.collaboratorAttendeeIds = d.collaboratorAttendeeIds.filter(id => String(id) !== String(removed.id));
      }
    });
  }
  renderAttendeesTable();
  renderMinutesDirectivesTable();
}

function updateAttendeeField(idx, field, value) {
  if (!minutesAttendeesRows[idx]) return;
  minutesAttendeesRows[idx][field] = value;
  // Danh sách "Người thực hiện" ở bảng Ý kiến chỉ đạo lấy trực tiếp từ Họ và tên ở đây -> đổi tên là
  // phải làm mới lại dropdown ngay để luôn khớp với Thành phần tham dự hiện tại.
  if (field === 'name') renderMinutesDirectivesTable();
}
// updateAttendeeNameOnInput(idx, value) — cùng bản vá bug thật với updateTplRowNameOnInput() ở trên (xem
// chú thích đầy đủ tại đó): ô "Họ Và Tên" bảng Thành Phần Tham Dự thật cũng gắn cả data-op-input lẫn
// data-op-change trên cùng 1 input, cùng bị cspCollectArgs() gộp chung dataset khiến rawValue của
// resolveAttendeeAccountInput() luôn là chuỗi "name" thay vì tên/gợi ý người dùng vừa chọn.
function updateAttendeeNameOnInput(idx, value) {
  updateAttendeeField(idx, 'name', value);
}

// Áp thông tin 1 tài khoản hệ thống vào dòng người tham dự thứ idx — chỉ điền vào Phòng/SĐT/Email khi
// Ô ĐANG TRỐNG (ưu tiên dữ liệu đã nhập tay/dành riêng cho cuộc họp, ví dụ email liên hệ khác lúc họp
// — đúng theo yêu cầu "email luôn lấy đúng email đã nhập ở Thành phần tham dự"), lưu liên kết username
// chính xác. Vẫn sửa tay lại được sau đó bình thường dù đã tự điền hay không.
//
// LỖI ĐÃ VÁ (11/2026, phản ánh bởi nhóm testing): dòng ĐANG liên kết 1 tài khoản (VD "Chuyên viên kế
// toán") rồi đổi Họ Và Tên sang 1 tài khoản KHÁC (VD "Chuyên viên nhân sự") — "chỉ điền khi trống" ở
// trên khiến Chức Danh/Phòng/SĐT/Email vẫn giữ NGUYÊN của tài khoản CŨ (đã tự điền từ lần liên kết trước
// nên không còn "trống" để điền lại), dù Họ Và Tên đã đổi đúng. switchingAccount = TRUE khi dòng này
// TRƯỚC ĐÓ đã liên kết 1 username KHÁC (không phải lần đầu liên kết, không phải chọn lại đúng người cũ)
// — lúc đó ghi đè LUÔN 4 field theo tài khoản MỚI (không chờ "trống" nữa), vì dữ liệu cũ gần như chắc
// chắn là của người CŨ, không còn đúng cho người MỚI. Lần đầu liên kết (a.username đang null) vẫn giữ
// nguyên hành vi "chỉ điền khi trống" như cũ (ưu tiên dữ liệu đã nhập tay riêng cho cuộc họp này).
function applyAttendeeSystemUser(idx, user) {
  const a = minutesAttendeesRows[idx];
  if (!a) return;
  const switchingAccount = !!a.username && a.username !== user.username;
  a.username = user.username;
  a.name = user.name;
  a.title = (switchingAccount ? '' : a.title) || user.jobTitle || '';
  a.dept = (switchingAccount ? '' : a.dept) || user.dept || '';
  a.phone = (switchingAccount ? '' : a.phone) || user.phone || '';
  a.email = (switchingAccount ? '' : a.email) || user.email || '';
}

// Bật/tắt liên kết tài khoản hệ thống cho 1 người tham dự. Chuyển sang "Không": chỉ gỡ liên kết username,
// GIỮ NGUYÊN toàn bộ dữ liệu đã nhập/tự điền trước đó. Chuyển sang "Có": thử tìm lại theo tên hiện có —
// nếu khớp đúng DUY NHẤT 1 tài khoản thì tự liên kết + điền lại thông tin ngay, không cần gõ lại tên.
function toggleAttendeeHasAccount(idx, value) {
  const a = minutesAttendeesRows[idx];
  if (!a) return;
  a.hasAccount = value;
  if (value === 'NO') {
    a.username = null;
  } else {
    const matches = DB.users.filter(u => (u.name || '').trim().toLowerCase() === (a.name || '').trim().toLowerCase());
    if (matches.length === 1) applyAttendeeSystemUser(idx, matches[0]);
  }
  renderAttendeesTable();
  renderMinutesDirectivesTable();
}

// Xử lý khi rời khỏi (blur/chọn gợi ý) ô Họ và tên lúc Tài khoản = Có: nếu giá trị đang gõ đúng định
// dạng gợi ý lấy từ danh sách hệ thống ("Tên — Phòng (username)") thì liên kết CHÍNH XÁC theo username
// nhúng sẵn trong đó (tránh khớp nhầm khi trùng tên), rồi rút gọn ô lại chỉ còn Họ và tên cho gọn gàng.
// Gõ tự do không khớp gợi ý nào (chưa chọn, hoặc gõ sai) thì chỉ gỡ liên kết cũ (nếu có) — KHÔNG chặn
// nhập, người dùng có thể gõ tiếp/chọn lại sau.
function resolveAttendeeAccountInput(idx, rawValue) {
  const a = minutesAttendeesRows[idx];
  if (!a) return;
  const m = rawValue.match(/^(.*) — .*\(([^()]+)\)$/);
  const user = m ? DB.users.find(u => u.username === m[2].trim()) : null;
  if (user) {
    applyAttendeeSystemUser(idx, user);
  } else {
    a.name = rawValue;
    a.username = null;
  }
  renderAttendeesTable();
  renderMinutesDirectivesTable();
}

// populateSystemUsersDatalist() ĐÃ DỜI sang core.js (rà soát chuyên sâu 10/2026 — hàm này cần LUÔN sẵn
// sàng ngay từ lúc đăng nhập cho finishLogin() gọi làm lưới an toàn chung, nhưng module-bienbanhop.js
// chỉ nạp LƯỜI theo tab) — xem chú thích đầy đủ tại định nghĩa mới, ngay trước sddSetOptions() (core.js).

// Picker "Lái xe được phân công" (Đăng Ký Xe > Xử lý duyệt) trước đây dùng chung systemUsersDatalist,
// tìm ra TOÀN BỘ nhân viên công ty thay vì đúng nhóm tài xế thực tế — vì hệ thống chưa có khái niệm
// "tài xế" nào để lọc theo. Đã thêm field user.isDriver (đánh dấu trong Quản Lý Người Dùng), lọc riêng
// ở đây — audit Đợt 5, Giai đoạn 4, đã xác nhận với người dùng cần làm.
function populateCarDriversDatalist() {
  const datalist = document.getElementById('carDriversDatalist');
  if (!datalist) return;
  sddSetOptions('carDriversDatalist', DB.users.filter(u => u.active !== false && u.isDriver).map(u => `${u.name} — ${u.dept || 'Chưa rõ phòng'} (${u.username})`));
}

function renderAttendeesTable() {
  const tbody = document.getElementById('minutesAttendeesTableBody');
  if (!tbody) return;

  populateSystemUsersDatalist();

  tbody.innerHTML = minutesAttendeesRows.map((a, idx) => {
    const hasAccount = a.hasAccount === 'YES';
    const nameCell = hasAccount
      ? `<input value="${escapeHtml(a.name)}" data-sdd-list="systemUsersDatalist" autocomplete="off" data-op-input="updateAttendeeNameOnInput" data-op-change="resolveAttendeeAccountInput" data-arg0="${idx}" data-arg-value="1" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Gõ để tìm tài khoản hệ thống...">
         ${a.username ? `<div class="text-[10px] text-emerald-700 mt-0.5">✓ Đã liên kết tài khoản: ${escapeHtml(a.username)}</div>` : '<div class="text-[10px] text-amber-600 mt-0.5">Chưa liên kết — chọn từ gợi ý</div>'}`
      : `<input value="${escapeHtml(a.name)}" data-op-input="updateAttendeeField" data-arg0="${idx}" data-arg1="name" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Họ và tên">`;
    return `
    <tr>
      <td class="border p-1 text-center">${idx + 1}</td>
      <td class="border p-1">
        <select data-op-change="toggleAttendeeHasAccount" data-arg0="${idx}" data-arg-value="1" class="w-full border-0 p-0.5 text-xs bg-white focus:outline-none">
          <option value="NO" ${!hasAccount ? 'selected' : ''}>Không</option>
          <option value="YES" ${hasAccount ? 'selected' : ''}>Có</option>
        </select>
      </td>
      <td class="border p-1">${nameCell}</td>
      <td class="border p-1"><input value="${escapeHtml(a.title)}" data-op-input="updateAttendeeField" data-arg0="${idx}" data-arg1="title" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Chức danh"></td>
      <td class="border p-1"><input value="${escapeHtml(a.dept)}" data-op-input="updateAttendeeField" data-arg0="${idx}" data-arg1="dept" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Phòng"></td>
      <td class="border p-1"><input value="${escapeHtml(a.phone)}" data-op-input="updateAttendeeField" data-arg0="${idx}" data-arg1="phone" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="SĐT"></td>
      <td class="border p-1"><input type="email" value="${escapeHtml(a.email || '')}" data-op-input="updateAttendeeField" data-arg0="${idx}" data-arg1="email" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="email@company.com"></td>
      <td class="border p-1 text-center"><button type="button" data-op="removeAttendeeRow" data-arg0="${idx}" class="text-red-600 font-bold hover:text-red-800" title="Xoá dòng">✕</button></td>
    </tr>
  `;
  }).join('');
}

// --- Bảng "Ý kiến chỉ đạo" nhập trực tiếp trong biên bản — mỗi dòng gán ngay cho 1 người cụ thể;
// dòng nào có gán người thực hiện sẽ TỰ ĐỘNG được tạo thành Công việc ngay khi lưu biên bản (xem
// autoCreateTasksFromDirectives()) — không cần bấm "Giao việc" thủ công từng dòng như trước nữa. ---
function addMinutesDirectiveRow() {
  minutesDirectives.push({ id: genMinutesDirectiveId(), content: '', assignedToAttendeeId: '', collaboratorAttendeeIds: [], deadline: '' });
  renderMinutesDirectivesTable();
}

function removeMinutesDirectiveRow(idx) {
  minutesDirectives.splice(idx, 1);
  renderMinutesDirectivesTable();
}

function updateMinutesDirectiveField(idx, field, value) {
  if (!minutesDirectives[idx]) return;
  minutesDirectives[idx][field] = value;
}

function renderMinutesDirectivesTable() {
  const tbody = document.getElementById('minutesDirectivesTableBody');
  if (!tbody) return;

  // Người thực hiện/phối hợp lấy TRỰC TIẾP từ Thành phần tham dự (không lọc theo tài khoản hệ thống
  // nữa) — mọi người tham dự có nhập tên đều chọn được, kể cả khi không có tài khoản hệ thống. Việc
  // gán liên kết username (nếu trùng tên 1 tài khoản) diễn ra ở autoCreateTasksFromDirectives() khi
  // lưu biên bản, không phải ở đây — dropdown chỉ cần phản ánh đúng Thành phần tham dự hiện tại.
  const namedAttendees = minutesAttendeesRows.filter(a => (a.name || '').trim());

  tbody.innerHTML = minutesDirectives.map((d, idx) => {
    const collaboratorIds = (Array.isArray(d.collaboratorAttendeeIds) ? d.collaboratorAttendeeIds : []).map(String);
    return `
    <tr>
      <td class="border p-1 text-center">${idx + 1}</td>
      <td class="border p-1"><input value="${escapeHtml(d.content)}" data-op-input="updateMinutesDirectiveField" data-arg0="${idx}" data-arg1="content" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none" placeholder="Nội dung chỉ đạo cụ thể..."></td>
      <td class="border p-1">
        <select data-op-change="updateMinutesDirectiveField" data-arg0="${idx}" data-arg1="assignedToAttendeeId" data-arg-value="2" class="w-full border-0 p-0.5 text-xs bg-white focus:outline-none">
          <option value="">-- Chọn người --</option>
          ${namedAttendees.map(a => `<option value="${escapeHtml(a.id)}" ${String(d.assignedToAttendeeId) === String(a.id) ? 'selected' : ''}>${escapeHtml(a.name)}${a.dept ? ` (${escapeHtml(a.dept)})` : ''}</option>`).join('')}
        </select>
        ${namedAttendees.length === 0 ? '<div class="text-[10px] text-amber-600 mt-0.5">Chưa nhập Thành phần tham dự</div>' : ''}
      </td>
      <td class="border p-1">
        <div id="minutesCollabPicker_${idx}"></div>
      </td>
      <td class="border p-1"><input type="date" value="${escapeHtml(d.deadline)}" data-op-change="updateMinutesDirectiveField" data-arg0="${idx}" data-arg1="deadline" data-arg-value="2" class="w-full border-0 p-0.5 text-xs focus:outline-none"></td>
      <td class="border p-1 text-center"><button type="button" data-op="removeMinutesDirectiveRow" data-arg0="${idx}" class="text-red-600 font-bold hover:text-red-800" title="Xoá dòng">✕</button></td>
    </tr>
  `;
  }).join('');

  // Đổi từ <select multiple> (phải giữ Ctrl/Cmd để chọn nhiều — người dùng phản ánh khó dùng, 11/2026)
  // sang widget renderMultiSelectDropdown() dùng chung (chip + tìm-gõ-chọn), cùng khuôn với các picker
  // multi-select khác trong hệ thống. Phải gọi SAU khi gán .innerHTML (widget tự dựng lại nội dung bên
  // trong div#minutesCollabPicker_${idx} vừa chèn ở trên) — xem renderApprovalLevelsTable() ở
  // module-admin-submissiongroups.js làm mẫu cho đúng khuôn "1 widget/dòng bảng lặp".
  minutesDirectives.forEach((d, idx) => {
    const collaboratorIds = (Array.isArray(d.collaboratorAttendeeIds) ? d.collaboratorAttendeeIds : []).map(String);
    renderMultiSelectDropdown(`minutesCollabPicker_${idx}`, namedAttendees.map(a => ({ value: String(a.id), label: a.name })), collaboratorIds, {
      placeholder: '🔍 Tìm người để thêm...', emptyText: 'Chưa chọn người phối hợp.',
      onChange: vals => updateMinutesDirectiveField(idx, 'collaboratorAttendeeIds', vals)
    });
  });
}

// Áp kết quả tạo Công việc (server tự suy ra từ chỉ đạo đã gán người thực hiện, xem
// lib/recordActions.js buildTasksFromDirectives()/assignMinutesTasks()) vào DB.tasks cục bộ + gửi
// thông báo — gọi từ assignMinutesTasks() (nút "Giao việc" thủ công ở danh sách biên bản), KHÔNG còn
// gọi tự động ngay sau khi Lưu/Cập nhật biên bản nữa (đúng yêu cầu nghiệp vụ). KHÔNG tự tạo việc ở
// client (tránh giả mạo assignedBy/id...), chỉ áp kết quả server đã trả về.
function applyAutoCreatedTasks(createdTasks, minutesCode, minutesTitle) {
  (createdTasks || []).forEach(({ item: newTask, notify }) => {
    DB.tasks.unshift(newTask);
    logSystemAction('TASK', 'CREATE_TASK', `Giao việc [${newTask.title}] cho ${newTask.assignedToName}${newTask.externalAssignee ? ' (ngoài hệ thống)' : ''} (từ ${minutesCode})`, 'SUCCESS', minutesCode);

    // Email LUÔN lấy đúng email đã nhập ở Thành phần tham dự (không fallback email hệ thống) — áp
    // dụng đồng nhất cho cả người có và không có tài khoản hệ thống, đúng yêu cầu nghiệp vụ.
    if (notify?.assigneeEmail) {
      notifyRecipientsByEmail('TASK', 'NOTIFY_TASK_ASSIGNED', minutesCode, [{ name: newTask.assignedToName, email: notify.assigneeEmail }],
        `[VPDT] Bạn được giao công việc mới từ Biên bản họp: ${minutesTitle}`,
        `${currentUser.name} đã giao cho bạn công việc theo chỉ đạo trong biên bản họp "${minutesTitle}" (${minutesCode}): ${newTask.description}`);
    }
    if (notify?.collaboratorEmails?.length) {
      notifyRecipientsByEmail('TASK', 'NOTIFY_TASK_COLLABORATOR', minutesCode, notify.collaboratorEmails,
        `[VPDT] Bạn được phân công phối hợp thực hiện: ${minutesTitle}`,
        `${currentUser.name} đã phân công bạn phối hợp thực hiện chỉ đạo trong biên bản họp "${minutesTitle}" (${minutesCode}) cùng ${newTask.assignedToName}: ${newTask.description}`);
    }
  });
  return (createdTasks || []).length > 0;
}

// ==========================================
// HỘP NHẬP NỘI DUNG EMAIL TRƯỚC KHI GỬI CHO NGƯỜI THAM DỰ — mở ngay sau khi Lưu/Cập nhật biên bản
// thành công (cả 2 trường hợp). Khác các thông báo email khác trong hệ thống (nội dung cố định, gửi
// luôn) — ở đây người dùng tự soạn nội dung trước, "Hủy" thì KHÔNG gửi gì cả, nhập rồi bấm "Gửi" thì
// gửi ngay với đúng nội dung đã nhập.
// ==========================================
let pendingMinutesEmailNotify = null;

function openMinutesEmailComposeModal(recipients, code, title, isEdit) {
  pendingMinutesEmailNotify = { recipients: recipients || [], code, title };
  document.getElementById('minutesEmailComposeInfo').innerText =
    `Biên bản: ${title} (${code}) — ${(recipients || []).length} người tham dự có email. Bỏ tick người nào không muốn gửi.`;
  renderMinutesEmailRecipientsList(recipients || []);
  document.getElementById('minutesEmailComposeContent').value = isEdit
    ? `Biên bản họp "${title}" (${code}) vừa được cập nhật. Vui lòng đăng nhập hệ thống Văn phòng điện tử để xem chi tiết.`
    : `Biên bản họp "${title}" (${code}) đã được lập. Vui lòng đăng nhập hệ thống Văn phòng điện tử để xem chi tiết.`;
  document.getElementById('minutesEmailComposeModal').classList.remove('hidden');
}

// Danh sách người tham dự có email — mặc định tick hết (khớp hành vi cũ: gửi cho toàn bộ), người gửi
// có thể bỏ tick bớt trước khi bấm Gửi Email (xem confirmSendMinutesEmail() lọc theo checkbox này).
function renderMinutesEmailRecipientsList(recipients) {
  const container = document.getElementById('minutesEmailRecipientsList');
  container.innerHTML = recipients.length
    ? recipients.map((r, i) => `
        <label class="flex items-center gap-2 cursor-pointer hover:bg-rose-50 rounded px-1 py-0.5">
          <input type="checkbox" class="minutes-email-recipient-toggle" data-idx="${i}" checked>
          <span>${escapeHtml(r.name)} <span class="text-gray-400">(${escapeHtml(r.email)})</span></span>
        </label>
      `).join('')
    : `<p class="text-gray-400 italic">Không có người tham dự nào có email.</p>`;
}

function toggleAllMinutesEmailRecipients() {
  const boxes = document.querySelectorAll('.minutes-email-recipient-toggle');
  const allChecked = [...boxes].every(b => b.checked);
  boxes.forEach(b => { b.checked = !allChecked; });
}

function closeMinutesEmailComposeModal() {
  document.getElementById('minutesEmailComposeModal').classList.add('hidden');
  pendingMinutesEmailNotify = null;
}

function confirmSendMinutesEmail() {
  if (!pendingMinutesEmailNotify) return closeMinutesEmailComposeModal();
  const content = document.getElementById('minutesEmailComposeContent').value.trim();
  if (!content) return alert('Vui lòng nhập nội dung email!');

  const { recipients, code, title } = pendingMinutesEmailNotify;
  const checkedIdx = new Set([...document.querySelectorAll('.minutes-email-recipient-toggle:checked')].map(b => Number(b.dataset.idx)));
  const selectedRecipients = recipients.filter((r, i) => checkedIdx.has(i));
  if (selectedRecipients.length === 0) return alert('Vui lòng chọn ít nhất 1 người nhận!');

  notifyRecipientsByEmail('MINUTES', 'NOTIFY_MINUTES_CREATED', code, selectedRecipients,
    `[VPDT] Biên bản họp: ${title} (${code})`, content);
  closeMinutesEmailComposeModal();
}

async function submitMeetingMinutes(e) {
  e.preventDefault();
  if (editingMinutesId !== null) return updateMeetingMinutes(e);

  if (!canCreateMeetingMinutes(currentUser)) {
    return alert('⛔ Bạn không có quyền lập biên bản họp!');
  }

  const code = document.getElementById('minutesCode').value.trim();
  const linkedMeetingRaw = document.getElementById('minutesLinkedMeeting').value;
  const title = document.getElementById('minutesTitle').value.trim();
  const time = readMinutesDateTimeInputs();
  const location = document.getElementById('minutesLocation').value.trim();
  const chair = document.getElementById('minutesChair').value.trim();
  const secretary = document.getElementById('minutesSecretary').value.trim();
  const content = getMinutesEditorHtml();
  if (!content) return alert('⛔ Vui lòng nhập nội dung trao đổi / kết luận!');

  if (DB.meetingMinutes.some(m => m.code === code)) {
    return alert('Mã biên bản đã tồn tại!');
  }

  let customData;
  try {
    customData = await collectDynamicFieldsData('MEETING_MINUTES');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const validAttendees = minutesAttendeesRows.filter(a => a.name.trim()).map(a => ({ ...a }));
  const validDirectives = minutesDirectives.filter(d => d.content.trim()).map(d => ({ ...d }));

  const minutesPayload = {
    code,
    linkedMeetingId: linkedMeetingRaw ? parseInt(linkedMeetingRaw, 10) : null,
    title, time, location, chair, secretary,
    attendees: validAttendees,
    content, contentFormat: 'html',
    directives: validDirectives,
    customData,
    createdAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  };

  let newMinutes;
  try {
    const result = await callRecordCreate('minutes', minutesPayload);
    newMinutes = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.meetingMinutes.unshift(newMinutes);
  logSystemAction('MINUTES', 'CREATE_MINUTES', `Lập biên bản họp [${code} - ${title}]`, 'SUCCESS', code);
  alert('✅ Đã lưu biên bản họp thành công! Vui lòng nhập nội dung email để thông báo người tham dự (hoặc bấm Hủy nếu không cần gửi).');
  closeMinutesForm(); // về Danh Sách để thấy hồ sơ vừa lưu
  renderMeetingMinutes();

  const attendeeRecipients = validAttendees
    .filter(a => a.email && a.email.trim())
    .map(a => ({ name: a.name, email: a.email.trim() }));
  openMinutesEmailComposeModal(attendeeRecipients, newMinutes.code, newMinutes.title, false);
}

async function openEditMeetingMinutes(id) {
  const m = DB.meetingMinutes.find(x => x.id === id);
  if (!m) return;
  if (!canEditMeetingMinutesRecord(currentUser, m)) {
    return alert('⛔ Bạn không có quyền sửa biên bản họp này!');
  }
  // Chỉ admin còn qua được canEditMeetingMinutesRecord() ở trên khi biên bản đã khoá (m.tasksAssigned)
  // — hỏi lại rõ ràng để không sửa nhầm 1 biên bản đã giao việc như sửa bình thường.
  if (m.tasksAssigned && !confirm('⚠️ Biên bản này đã "Giao việc" nên bị khoá. Bạn đang sửa với quyền Admin (trường hợp khẩn cấp) — tiếp tục?')) {
    return;
  }

  editingMinutesId = id;
  openMinutesForm();
  document.getElementById('minutesCode').value = m.code;
  document.getElementById('minutesCode').readOnly = true;
  document.getElementById('minutesCode').classList.add('bg-gray-100', 'cursor-not-allowed');
  populateMinutesLinkSelect();
  document.getElementById('minutesLinkedMeeting').value = m.linkedMeetingId || '';
  document.getElementById('minutesTitle').value = m.title;
  setMinutesDateTimeInputs(m.time);
  document.getElementById('minutesLocation').value = m.location || '';
  document.getElementById('minutesChair').value = m.chair;
  document.getElementById('minutesSecretary').value = m.secretary;
  await setMinutesEditorContent(m);

  // Bù id ổn định + cột Tài khoản cho biên bản cũ lưu trước khi có 2 trường này: thử khớp tên với 1
  // tài khoản hệ thống DUY NHẤT (giống cách hệ thống từng làm ngầm trước đây) làm mặc định ban đầu —
  // Tài khoản = Có nếu khớp được, còn lại mặc định Không; người dùng vẫn sửa lại bình thường sau đó.
  minutesAttendeesRows = Array.isArray(m.attendees) ? m.attendees.map(a => {
    if (a.hasAccount) return { id: a.id || genAttendeeId(), ...a };
    const matches = DB.users.filter(u => (u.name || '').trim().toLowerCase() === (a.name || '').trim().toLowerCase());
    return { id: a.id || genAttendeeId(), hasAccount: matches.length === 1 ? 'YES' : 'NO', username: matches.length === 1 ? matches[0].username : null, ...a };
  }) : [];
  renderAttendeesTable();

  // Bù id ổn định cho chỉ đạo của biên bản cũ lưu trước khi có trường này (giống cách bù genAttendeeId
  // ở trên) — chỉ tạo mới khi thật sự thiếu, không đổi id đã có (Công việc cũ đã tạo còn tham chiếu tới).
  minutesDirectives = (m.directives || []).map(d => ({ ...d, id: d.id || genMinutesDirectiveId(), collaboratorAttendeeIds: Array.isArray(d.collaboratorAttendeeIds) ? [...d.collaboratorAttendeeIds] : [] }));
  renderMinutesDirectivesTable();

  // Trường bổ sung (Biểu Mẫu) — render lại (trống) rồi điền lại giá trị cũ, cùng khuôn openEditContract().
  renderDynamicInputsForModule('MEETING_MINUTES', 'dynamicFieldsContainer_MEETING_MINUTES');
  prefillDynamicFieldsData('dynamicFieldsContainer_MEETING_MINUTES', m.customData);

  document.getElementById('minutesSubmitBtn').innerText = '💾 Cập Nhật Biên Bản';
  document.getElementById('minutesCancelEditBtn').classList.remove('hidden');
  document.getElementById('minutesForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// resetMeetingMinutesForm() — nút "↺ Làm Mới" (data-op="confirmAndResetForm" data-arg1=
// "resetMeetingMinutesForm", xem core.js) VÀ luồng lưu biên bản thành công ở trên (trước đây các dòng
// reset viết thẳng tại chỗ gọi, factor ra đây tránh 2 nơi lệch nhau). Hành vi cần có GIỐNG HỆT
// cancelEditMeetingMinutes() ở dưới (thoát Sửa dở dang nếu có + trắng toàn bộ form kể cả bảng Thành
// Phần Tham Dự/Ý Kiến Chỉ Đạo/trường bổ sung/nút Lưu-Huỷ Sửa) — gọi lại thẳng hàm đó thay vì chép lại
// logic (KHÁC resetContractForm()/cancelEditContract() ở module-hopdong.js: 2 hàm đó có bước KHÁC nhau
// nên phải viết riêng — ở đây không có bước nào khác biệt nên dùng lại được nguyên vẹn). Không có ô tải
// tệp nào ở form này.
function resetMeetingMinutesForm() {
  cancelEditMeetingMinutes();
}

function cancelEditMeetingMinutes() {
  editingMinutesId = null;
  document.getElementById('minutesForm').reset();
  // form.reset() không đụng tới div contenteditable (không phải form control thật) — tự dọn, cùng khuôn
  // #internalContent ở module-internalcomms-nhipsong.js.
  const contentEd = document.getElementById('minutesContent');
  if (contentEd) contentEd.innerHTML = '';
  document.getElementById('minutesCode').value = generateMinutesCode(); // mã tự sinh cho lần lập MỚI tiếp theo (ô luôn readonly, không mở khoá nữa)
  minutesDirectives = [];
  minutesAttendeesRows = [];
  renderMinutesDirectivesTable();
  renderAttendeesTable();
  renderDynamicInputsForModule('MEETING_MINUTES', 'dynamicFieldsContainer_MEETING_MINUTES');
  document.getElementById('minutesSubmitBtn').innerText = 'Lưu Biên Bản Họp';
  document.getElementById('minutesCancelEditBtn').classList.add('hidden');
}

async function updateMeetingMinutes(e) {
  const m = DB.meetingMinutes.find(x => x.id === editingMinutesId);
  if (!m) { cancelEditMeetingMinutes(); return; }
  if (!canEditMeetingMinutesRecord(currentUser, m)) {
    cancelEditMeetingMinutes();
    return alert('⛔ Bạn không có quyền sửa biên bản họp này!');
  }

  const linkedMeetingRaw = document.getElementById('minutesLinkedMeeting').value;
  const attendees = minutesAttendeesRows.filter(a => a.name.trim()).map(a => ({ ...a }));

  // Trường bổ sung (Biểu Mẫu) — trước đây form Sửa không đọc lại container này, mọi chỉnh sửa/nhập mới
  // ở trường bổ sung khi Sửa biên bản họp bị ÂM THẦM BỎ QUA. Gộp với customData cũ (m.customData) để
  // giữ nguyên giá trị trường kiểu Tải tệp không được chọn lại — cùng khuôn updateContractReq().
  let customData;
  try {
    customData = { ...(m.customData || {}), ...(await collectDynamicFieldsData('MEETING_MINUTES')) };
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  // Giữ lại cờ taskCreated của các dòng chỉ đạo CŨ theo id ổn định — để nếu sau này biên bản được
  // "Giao việc" (assignMinutesTasks(), nút thủ công ở danh sách) thì không tạo trùng Công việc cho
  // dòng đã có, chỉ những dòng thực sự mới/chưa từng giao việc mới được tính vào. Trước đây khớp bằng
  // key content+assignedToAttendeeId (chuỗi) — 2 dòng chỉ đạo khác nhau nhưng trùng nội dung+người
  // thực hiện (VD sửa lại 1 dòng đã giao việc rồi thêm 1 dòng mới y hệt nội dung) sẽ bị trùng key,
  // khiến dòng MỚI bị gắn nhầm taskCreated=true (không bao giờ giao việc được) hoặc ngược lại dòng CŨ
  // đã giao việc bị mất cờ. Mỗi dòng chỉ đạo đã có id ổn định (genMinutesDirectiveId(), xem loadMinutesForEdit)
  // nên khớp thẳng theo id là chính xác tuyệt đối, không còn phụ thuộc nội dung có đổi hay không.
  const oldDirectivesById = new Map((m.directives || []).map(d => [d.id, d]));
  const directives = minutesDirectives.filter(d => d.content.trim()).map(d => {
    const old = oldDirectivesById.get(d.id);
    return { ...d, taskCreated: old ? !!old.taskCreated : false };
  });

  const editContent = getMinutesEditorHtml();
  if (!editContent) return alert('⛔ Vui lòng nhập nội dung trao đổi / kết luận!');

  const editPayload = {
    linkedMeetingId: linkedMeetingRaw ? parseInt(linkedMeetingRaw, 10) : null,
    title: document.getElementById('minutesTitle').value.trim(),
    time: readMinutesDateTimeInputs(),
    location: document.getElementById('minutesLocation').value.trim(),
    chair: document.getElementById('minutesChair').value.trim(),
    secretary: document.getElementById('minutesSecretary').value.trim(),
    attendees, content: editContent, contentFormat: 'html',
    directives, customData
  };

  let updated;
  try {
    const result = await callRecordAction('minutes', m.id, 'edit', editPayload);
    updated = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const idx = DB.meetingMinutes.findIndex(x => x.id === m.id);
  if (idx !== -1) DB.meetingMinutes[idx] = updated;

  logSystemAction('MINUTES', 'EDIT_MINUTES', `Cập nhật biên bản họp [${updated.code}]`, 'SUCCESS', updated.code);
  alert('✅ Đã cập nhật biên bản họp thành công! Vui lòng nhập nội dung email để thông báo người tham dự (hoặc bấm Hủy nếu không cần gửi).');
  closeMinutesForm(); // về Danh Sách để thấy hồ sơ vừa lưu
  renderMeetingMinutes();

  const attendeeRecipients = attendees
    .filter(a => a.email && a.email.trim())
    .map(a => ({ name: a.name, email: a.email.trim() }));
  openMinutesEmailComposeModal(attendeeRecipients, updated.code, updated.title, true);
}

function renderMeetingMinutes() {
  const tbody = document.getElementById('minutesTableBody');
  if (!tbody) return;

  const topicFilter = (document.getElementById('filterTopicMinutes')?.value || '').trim().toLowerCase();
  const fromDate = document.getElementById('filterFromDateMinutes')?.value || '';
  const toDate = document.getElementById('filterToDateMinutes')?.value || '';
  const keyword = (document.getElementById('filterKeywordMinutes')?.value || '').trim();

  // Chỉ hiện các biên bản người dùng có quyền XEM: admin/người có quyền minutesView, người tạo,
  // hoặc có tên trong Thành phần tham dự của chính biên bản đó.
  const visible = DB.meetingMinutes.filter(m => {
    if (!canViewMeetingMinutesRecord(currentUser, m)) return false;
    if (topicFilter && !(m.title || '').toLowerCase().includes(topicFilter)) return false;
    if (!isInDateRange(m.createdAt, fromDate, toDate)) return false;
    if (!matchesKeywordFields([m.code, m.title, m.chair, m.creatorName, m.creator, m.dept, m.content, m.location, m.secretary, ...customDataSearchValues(m.customData)], keyword)) return false;

    return true;
  });

  document.getElementById('paginationContainer_minutes').innerHTML = buildPaginationBoxHTML('minutes', 'renderMeetingMinutes');
  const pageItems = paginateList('minutes', sortByCreatedAtDesc(visible), 'renderMeetingMinutes', 'biên bản');

  if (pageItems.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center p-6 text-gray-500 italic">Không tìm thấy biên bản họp phù hợp.</td></tr>`;
    return;
  }

  tbody.innerHTML = pageItems.map(m => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-rose-800">${escapeHtml(m.code)}<br><span class="text-xs text-gray-500 font-normal">${escapeHtml(m.title)}</span></td>
      <td class="border p-2 text-xs">${escapeHtml(m.time)}${m.location ? `<br><span class="text-gray-400">${escapeHtml(m.location)}</span>` : ''}</td>
      <td class="border p-2 text-xs">CT: ${escapeHtml(m.chair)}<br>TK: ${escapeHtml(m.secretary)}</td>
      <td class="border p-2 text-center">${m.tasksAssigned ? '<span class="text-emerald-700 font-bold">✅ Đã hoàn thành giao việc theo chỉ đạo</span>' : (m.directives || []).length}</td>
      <td class="border p-2 text-center space-x-1">
        ${(() => {
          const primaryBtnHTML = `<button data-op="runMinutesAction" data-arg0="${m.id}" data-arg1="detail" class="bg-rose-600 text-white px-2 py-1 rounded text-xs hover:bg-rose-700 font-bold">🔍 Xem chi tiết</button>`;
          const secondaryOptions = [];
          // "Giao việc" chỉ hiện khi CHƯA giao (chưa khoá) và có ít nhất 1 chỉ đạo đã gán người thực
          // hiện, chưa từng tạo việc — không có chỉ đạo đã gán thì không có gì để giao việc.
          const hasAssignableDirectives = (m.directives || []).some(d => d.assignedToAttendeeId && !d.taskCreated);
          if (!m.tasksAssigned && hasAssignableDirectives && canEditMeetingMinutesRecord(currentUser, m)) secondaryOptions.push({ value: 'assignTasks', label: '📌 Giao việc' });
          if (canDownloadMeetingMinutesRecord(currentUser, m)) secondaryOptions.push({ value: 'download', label: '⬇️ Tải' });
          if (canEditMeetingMinutesRecord(currentUser, m)) secondaryOptions.push({ value: 'edit', label: '✏️ Sửa' });
          if (canDeleteMeetingMinutesRecord(currentUser, m)) secondaryOptions.push({ value: 'delete', label: '🗑️ Xóa' });
          return buildActionCell(m.id, primaryBtnHTML, secondaryOptions, 'runMinutesAction');
        })()}
      </td>
    </tr>
  `).join('');
}

// Hàm điều phối cho khối "Thao Tác" của Biên bản họp (xem buildActionCell()).
function runMinutesAction(id, action) {
  switch (action) {
    case 'detail': viewMeetingMinutesDetails(id); break;
    case 'assignTasks': confirmAssignMinutesTasks(id); break;
    case 'download': downloadMeetingMinutes(id); break;
    case 'edit': openEditMeetingMinutes(id); break;
    case 'delete': deleteMeetingMinutes(id); break;
  }
}

// "Giao việc" thủ công (nút ở danh sách biên bản họp) — tạo Công việc hàng loạt cho MỌI chỉ đạo đã
// gán người thực hiện, rồi khoá biên bản (không sửa được nữa, trừ admin khẩn cấp — xem
// canEditMeetingMinutesRecord()/editMinutes() ở lib/recordActions.js).
function confirmAssignMinutesTasks(id) {
  const m = DB.meetingMinutes.find(x => x.id === id);
  if (!m) return;
  const count = (m.directives || []).filter(d => d.assignedToAttendeeId && !d.taskCreated).length;
  showConfirmModal({
    title: '📌 Giao Việc Theo Chỉ Đạo',
    bodyHTML: `Sẽ tạo <b>${count}</b> công việc từ các chỉ đạo đã gán người thực hiện trong biên bản <b>${escapeHtml(m.code)}</b>. Sau khi giao việc, biên bản này sẽ bị <b>khoá, không thể sửa</b> (trừ Admin trong trường hợp khẩn cấp). Bạn có chắc chắn muốn tiếp tục?`,
    confirmLabel: '📌 Giao Việc',
    onConfirm: () => assignMinutesTasksAction(id)
  });
}

async function assignMinutesTasksAction(id) {
  let updated, createdTasks;
  try {
    const result = await callRecordAction('minutes', id, 'assign-tasks', {});
    updated = result.item;
    createdTasks = result.createdTasks;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const idx = DB.meetingMinutes.findIndex(x => x.id === id);
  if (idx !== -1) DB.meetingMinutes[idx] = updated;
  applyAutoCreatedTasks(createdTasks, updated.code, updated.title);
  logSystemAction('MINUTES', 'ASSIGN_MINUTES_TASKS', `Giao việc theo chỉ đạo biên bản họp [${updated.code}] — đã tạo ${createdTasks.length} công việc, biên bản chuyển sang khoá`, 'SUCCESS', updated.code);
  alert(`✅ Đã giao việc thành công! Đã tạo ${createdTasks.length} công việc. Biên bản đã được khoá, không thể sửa nữa.`);
  renderMeetingMinutes();
  // Bấm từ nút "Giao việc" theo TỪNG dòng chỉ đạo trong modal Chi tiết (xem viewMeetingMinutesDetails())
  // thì modal đó vẫn đang mở — render lại để nút biến mất đúng ngay lập tức (không thì vẫn hiện nút cũ
  // dù đã tạo việc xong, tới lần mở lại modal mới cập nhật).
  const viewModal = document.getElementById('viewDocModal');
  if (viewModal && !viewModal.classList.contains('hidden')) viewMeetingMinutesDetails(id);
}

function deleteMeetingMinutes(id) {
  const m = DB.meetingMinutes.find(x => x.id === id);
  if (!m) return;
  if (!canDeleteMeetingMinutesRecord(currentUser)) {
    return alert('⛔ Bạn không có quyền xóa biên bản họp này!');
  }
  showConfirmModal({
    title: 'Xóa biên bản họp',
    bodyHTML: `Bạn có chắc chắn muốn xóa biên bản họp <b>${escapeHtml(m.code)}</b>? Hành động này không thể hoàn tác.`,
    confirmLabel: 'Xóa',
    onConfirm: async () => {
      try {
        await callRecordAction('minutes', id, 'delete');
      } catch (err) { return alert(`⛔ ${err.message}`); }
      DB.meetingMinutes = DB.meetingMinutes.filter(x => x.id !== id);
      logSystemAction('MINUTES', 'DELETE_MINUTES', `Xóa biên bản họp [${m.code} - ${m.title}]`, 'SUCCESS', m.code);
      renderMeetingMinutes();
    }
  });
}

// Mục 5 (yêu cầu nghiệp vụ 9/2026, "in phiếu phải khớp xem phiếu"): buildMeetingMinutesCoreHTML() là
// hàm DUY NHẤT dựng nội dung "lõi" của Biên Bản Họp — dùng CHUNG cho cả Xem (viewMeetingMinutesDetails,
// hiện SỐNG trong #viewModalContent, có thêm nút "Giao việc"/trạng thái việc) LẪN Tải/In
// (buildMeetingMinutesDocumentHTML, file .html độc lập/khung in — KHÔNG có nút thao tác). Trước đây 2
// đường này tự dựng HTML riêng, lệch cả nội dung (Xem thiếu chân ký, Tải thiếu Giao việc) lẫn class CSS
// (Xem dùng Tailwind thô, Tải dùng .md-*) — nay dùng chung ĐÚNG 1 bộ class .minutes-doc/.md-* cho cả
// 2 nơi. CSS .minutes-doc/.md-* SỐNG Ở 2 CHỖ (mirror .approval-slip/.as-* — xem chú thích app.css):
// bản trong app.css (nạp global) phục vụ Xem trực tiếp trong app (CSP style-src chặn <style> nội tuyến
// nên KHÔNG thể nhúng <style> vào #viewModalContent); bản nhúng qua <style> ở buildMeetingMinutesDocumentHTML()
// bên dưới phục vụ file tải về/khung in (mở qua file://, không load được app.css của app).
// interactive=true (Xem): thêm cột "Tình trạng giao việc" (nút Giao việc/trạng thái Công Việc realtime)
// vào bảng Ý Kiến Chỉ Đạo. interactive=false (Tải/In): bỏ cột đó, thêm khối chân ký ngang (mirror ĐÚNG
// bố cục .as-sign-row/.as-sign-col — flex căn giữa, cân đối — theo yêu cầu người dùng, KHÔNG dùng bảng
// 2 cột cứng 50/50 như cũ) — chân ký chỉ có ý nghĩa trên bản chính thức, không cần hiện khi đang Xem
// tạm trong app.
// "Nội Dung Trao Đổi / Kết Luận" an toàn để gán vào .md-body-text (11/2026) — biên bản MỚI
// (contentFormat='html') đã được SERVER sanitize allowlist (normalizeMeetingMinutesContent(),
// lib/createValidation.js) khi lưu; lọc THÊM 1 lần DOMPurify ở đây trước khi gán innerHTML (lớp phòng thủ
// thứ 2, cùng khuôn hydrateInternalRichBody() ở module-internalcomms-nhipsong.js) rồi chèn THẲNG (không
// escapeHtml — đã an toàn qua 2 lớp lọc). Biên bản CŨ (không có contentFormat, văn bản thuần) giữ NGUYÊN
// cách hiển thị cũ: escapeHtml() + .md-body-text{white-space:pre-wrap} (app.css) tự xuống dòng theo \n.
async function minutesSafeBodyHtml(m) {
  if (m.contentFormat === 'html') {
    try { return await sanitizeMinutesRichHtml(m.content); } catch (_) { return escapeHtml(m.content); }
  }
  return escapeHtml(m.content);
}

function buildMeetingMinutesCoreHTML(m, { interactive, bodyHtml }) {
  const attendeesRows = Array.isArray(m.attendees) ? m.attendees : [];
  const attendeeRowsHTML = attendeesRows.map((a, idx) => `
    <tr><td>${idx + 1}</td><td>${escapeHtml(a.name)}</td><td>${escapeHtml(a.title || '')}</td><td>${escapeHtml(a.dept || '')}</td><td>${escapeHtml(a.phone || '')}</td></tr>
  `).join('') || `<tr><td colspan="5" class="md-empty-note">Không có thành phần tham dự</td></tr>`;

  // Tra đúng Công việc đã sinh ra từ TỪNG dòng chỉ đạo (Task.sourceDirectiveId khớp d.id, hoặc chỉ số
  // mảng cho biên bản cũ chưa có id — xem buildTasksFromDirectives() ở lib/recordActions.js) để hiện
  // trực tiếp trạng thái/tiến độ/gia hạn/huỷ MỚI NHẤT ngay tại đây, không cần mở thêm màn hình khác
  // (modal Chi tiết Công việc dùng chung id "taskDetailModal" z-50 sẽ bị che khuất phía sau modal Chi
  // tiết Biên bản đang mở ở z-[55] — xem quy ước z-index chung của hệ thống — nên KHÔNG mở lồng ở đây).
  // CHỈ tính/hiện khi interactive=true — bản Tải/In không cần cột này.
  const directiveRows = (m.directives || []).map((d, idx) => {
    const resolved = resolveDirectiveAttendee(m.attendees, d.assignedToAttendeeId);
    const collaboratorNames = (Array.isArray(d.collaboratorAttendeeIds) ? d.collaboratorAttendeeIds : [])
      .map(id => resolveDirectiveAttendee(m.attendees, id)?.name).filter(Boolean);
    const collaboratorsHTML = collaboratorNames.length ? escapeHtml(collaboratorNames.join(', ')) : (interactive ? '<span class="md-empty-note">Không có</span>' : '');

    let statusCell = '';
    if (interactive) {
      const task = DB.tasks.find(t => t.sourceType === 'MEETING_MINUTES' && t.sourceCode === m.code && t.sourceDirectiveId === (d.id != null ? d.id : idx));
      if (task) {
        const recentHistory = (task.history || []).slice(-3).reverse()
          .map(h => `<li>${escapeHtml(h.time)} — ${escapeHtml(h.byName)}: ${escapeHtml(h.action)}${h.note ? ` (${escapeHtml(h.note)})` : ''}</li>`).join('');
        statusCell = `
          <div class="md-task-status">
            <div><b>${TASK_STATUS_LABELS[task.status] || task.status}</b>${task.extensionCount ? ` <span class="md-task-extension">(gia hạn ${task.extensionCount} lần)</span>` : ''}</div>
            ${task.pendingExtension ? `<div class="md-task-pending-note">⏳ Đang chờ duyệt gia hạn tới <b>${escapeHtml(task.pendingExtension.newDeadline)}</b> — Lý do: ${escapeHtml(task.pendingExtension.reason)}</div>` : ''}
            ${task.pendingCancellation ? `<div class="md-task-pending-note md-task-pending-cancel">⏳ Đang chờ duyệt huỷ — Lý do: ${escapeHtml(task.pendingCancellation.reason)}</div>` : ''}
            ${recentHistory ? `<ul class="md-task-history">${recentHistory}</ul>` : ''}
          </div>`;
      } else if (d.assignedToAttendeeId) {
        // Nút "Giao việc" theo TỪNG dòng chỉ đạo — dùng CHUNG đúng 1 đường tạo việc với nút "Giao
        // việc" hàng loạt (confirmAssignMinutesTasks()/assignMinutesTasksAction(), xem trên) thay
        // vì mở modal Giao Việc thủ công riêng như trước đây: đường cũ không set
        // sourceType/sourceCode/sourceDirectiveId (server createTask() ép cứng sourceType='MANUAL'),
        // nên nút không bao giờ tự ẩn (lookup task theo sourceDirectiveId ở trên luôn thất bại) và
        // có thể bấm lại nhiều lần tạo trùng việc; việc tạo ra cũng khởi động ở TODO thay vì DOING,
        // và d.taskCreated/m.tasksAssigned không được set nên biên bản không khoá lại như thiết kế.
        // assign-tasks ở server xử lý theo LÔ (mọi chỉ đạo đã gán người còn thiếu việc trong CÙNG 1
        // biên bản, xem buildTasksFromDirectives()) rồi khoá cả biên bản — không có API tạo riêng
        // lẻ 1 chỉ đạo, nên bấm ở bất kỳ dòng nào cũng tạo đủ việc còn thiếu + khoá biên bản, đúng
        // ĐÚNG NHƯ nút "Giao việc" hàng loạt ở danh sách đã làm — không phải hành vi mới.
        statusCell = m.tasksAssigned
          ? '<span class="md-empty-note">Chưa giao việc</span>'
          : (canEditMeetingMinutesRecord(currentUser, m) ? `<button data-op="confirmAssignMinutesTasks" data-arg0="${m.id}" class="md-assign-btn">📌 Giao việc</button>` : '<span class="md-empty-note">Chưa giao việc</span>');
      } else {
        statusCell = '<span class="md-empty-note">Chưa gán</span>';
      }
    }

    return `<tr><td>${idx + 1}</td><td>${escapeHtml(d.content)}</td><td>${escapeHtml(resolved ? resolved.name : 'Chưa gán')}</td><td>${collaboratorsHTML}</td><td>${escapeHtml(formatDateVN(d.deadline || ''))}</td>${interactive ? `<td class="md-items-center">${statusCell}</td>` : ''}</tr>`;
  }).join('') || `<tr><td colspan="${interactive ? 6 : 5}" class="md-empty-note">Không có ý kiến chỉ đạo</td></tr>`;

  return `
    <div class="minutes-doc">
      <div class="md-watermark">HCRC WORKSPACE</div>
      <div class="md-content">
        <div class="md-header">
          <div class="md-code">Mã biên bản: ${escapeHtml(m.code)}</div>
          <div class="md-title">Biên Bản Họp</div>
          <div>${escapeHtml(m.title)}</div>
        </div>

        <table class="md-field-table">
          <tr><td class="md-label">Thời gian họp:</td><td>${escapeHtml(m.time)}</td></tr>
          <tr><td class="md-label">Địa điểm:</td><td>${escapeHtml(m.location || '')}</td></tr>
          <tr><td class="md-label">Chủ trì:</td><td>${escapeHtml(m.chair)}</td></tr>
          <tr><td class="md-label">Thư ký:</td><td>${escapeHtml(m.secretary)}</td></tr>
        </table>

        <div class="md-section-title">Thành Phần Tham Dự</div>
        <table class="md-items-table">
          <thead><tr><th>STT</th><th>Họ và tên</th><th>Chức danh</th><th>Phòng</th><th>SĐT</th></tr></thead>
          <tbody>${attendeeRowsHTML}</tbody>
        </table>

        <div class="md-section-title">Nội Dung Biên Bản</div>
        <div class="md-body-text">${bodyHtml != null ? bodyHtml : escapeHtml(m.content)}</div>

        <div class="md-section-title">Ý Kiến Chỉ Đạo</div>
        <table class="md-items-table">
          <thead><tr><th>STT</th><th>Nội dung chỉ đạo</th><th>Người thực hiện</th><th>Người phối hợp</th><th>Hạn hoàn thành</th>${interactive ? '<th>Tình trạng giao việc</th>' : ''}</tr></thead>
          <tbody>${directiveRows}</tbody>
        </table>

        <div class="md-sign-row">
          <div class="md-sign-col"><span class="md-sign-role">Thư Ký</span>${escapeHtml(m.secretary)}</div>
          <div class="md-sign-col"><span class="md-sign-role">Chủ Trì</span>${escapeHtml(m.chair)}</div>
        </div>
        <div class="md-footer-note">Biên bản được lập trên Hệ thống Văn phòng điện tử (VPĐT) lúc ${escapeHtml(m.createdAt)}.</div>
      </div>
    </div>
  `;
}

async function viewMeetingMinutesDetails(id) {
  const m = DB.meetingMinutes.find(x => x.id === id);
  if (!m) return;
  if (!canViewMeetingMinutesRecord(currentUser, m)) {
    return alert('⛔ Bạn không có quyền xem biên bản họp này!');
  }

  document.getElementById('viewModalTitle').innerText = `📝 ${m.title} (${m.code})`;
  document.getElementById('viewModalSub').innerText = `Chủ trì: ${m.chair} | Thư ký: ${m.secretary}`;
  document.getElementById('viewModalFooterInfo').innerText = `Người lập: ${m.creator}${m.lastEditedBy ? ` | Sửa lần cuối bởi: ${m.lastEditedBy} lúc ${m.lastEditedAt}` : ''}`;

  const bodyHtml = await minutesSafeBodyHtml(m);
  document.getElementById('viewModalContent').innerHTML = buildMeetingMinutesCoreHTML(m, { interactive: true, bodyHtml });
  document.getElementById('viewDocModal').classList.remove('hidden');
}

// Dựng văn bản Biên Bản Họp hoàn chỉnh để in/tải — tự thân (không phụ thuộc app.css của trang chính)
// vì file tải về/khung in không load được app.css, theo đúng cách đã làm cho Phiếu Phê Duyệt
// (APPROVAL_SLIP_CSS ở core.js). Nội dung lõi dùng CHUNG buildMeetingMinutesCoreHTML() ở trên — CSS
// .minutes-doc/.md-* ở đây PHẢI giữ nguyên y hệt bản trong app.css (xem chú thích ở app.css).
function buildMeetingMinutesDocumentHTML(m, bodyHtml) {
  const css = `
        .minutes-doc { font-family: 'Times New Roman', Georgia, serif; color: #111; background: #fff; padding: 24px; max-width: 800px; margin: 0 auto; position: relative; font-size: 13px; line-height: 1.6; }
        .minutes-doc .md-watermark { position: absolute; top: 45%; left: 50%; transform: translate(-50%,-50%) rotate(-28deg); font-size: 28px; font-weight: bold; color: rgba(0,0,0,0.06); white-space: nowrap; pointer-events: none; z-index: 0; text-transform: uppercase; text-align: center; }
        .minutes-doc .md-content { position: relative; z-index: 1; }
        .minutes-doc .md-header { text-align: center; margin-bottom: 10px; }
        .minutes-doc .md-code { font-size: 11px; color: #555; }
        .minutes-doc .md-title { font-size: 19px; font-weight: bold; text-transform: uppercase; margin: 6px 0; }
        .minutes-doc table.md-field-table { width: 100%; border-collapse: collapse; margin: 8px 0; }
        .minutes-doc table.md-field-table td { padding: 3px 4px; vertical-align: top; }
        .minutes-doc .md-label { font-weight: bold; width: 160px; white-space: nowrap; }
        .minutes-doc .md-section-title { font-weight: bold; margin-top: 14px; margin-bottom: 4px; background: #f0f0f0; padding: 4px 6px; }
        .minutes-doc .md-body-text { white-space: pre-wrap; }
        .minutes-doc .md-body-text ul { list-style: disc; padding-left: 20px; }
        .minutes-doc .md-body-text ol { list-style: decimal; padding-left: 20px; }
        .minutes-doc table.md-items-table { width: 100%; border-collapse: collapse; margin: 6px 0; font-size: 12px; }
        .minutes-doc table.md-items-table th, .minutes-doc table.md-items-table td { border: 1px solid #999; padding: 4px 6px; }
        .minutes-doc table.md-items-table th { background: #f0f0f0; font-weight: bold; text-align: center; }
        .minutes-doc .md-items-center { text-align: center; }
        .minutes-doc .md-empty-note { text-align: center; color: #888; font-style: italic; }
        .minutes-doc .md-task-status { text-align: left; }
        .minutes-doc .md-task-status ul { margin: 0; }
        .minutes-doc .md-task-extension { color: #c2410c; }
        .minutes-doc .md-task-pending-note { background: #fff7ed; border: 1px solid #fed7aa; border-radius: 4px; padding: 3px 5px; font-size: 10px; margin-top: 2px; }
        .minutes-doc .md-task-pending-cancel { background: #fef2f2; border-color: #fecaca; }
        .minutes-doc .md-task-history { font-size: 10px; color: #6b7280; list-style: disc; padding-left: 14px; margin-top: 2px; }
        .minutes-doc .md-assign-btn { background: #7c3aed; color: #fff; border: none; border-radius: 4px; padding: 2px 8px; font-size: 11px; font-weight: bold; cursor: pointer; }
        .minutes-doc .md-sign-row { display: flex; justify-content: center; flex-wrap: wrap; gap: 36px; margin-top: 30px; padding-top: 18px; border-top: 1px solid #ddd; }
        .minutes-doc .md-sign-col { flex: 0 1 150px; max-width: 170px; text-align: center; vertical-align: top; }
        .minutes-doc .md-sign-role { font-weight: bold; text-transform: uppercase; display: block; margin-bottom: 44px; }
        .minutes-doc .md-footer-note { margin-top: 16px; font-size: 11px; color: #444; border-top: 1px solid #ccc; padding-top: 6px; }
        @media print { .minutes-doc { padding: 0; } }
  `;
  return `<style>${css}</style>${buildMeetingMinutesCoreHTML(m, { interactive: false, bodyHtml })}`;
}

async function downloadMeetingMinutes(id) {
  const m = DB.meetingMinutes.find(x => x.id === id);
  if (!m) return;
  if (!canDownloadMeetingMinutesRecord(currentUser, m)) {
    return alert('⛔ Bạn không có quyền tải biên bản họp này!');
  }
  const bodyHtml = await minutesSafeBodyHtml(m);
  const fullHtml = standaloneHtmlRestoreStyles(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Bien Ban Hop - ${escapeHtml(m.code)}</title></head><body>${buildMeetingMinutesDocumentHTML(m, bodyHtml)}</body></html>`);
  const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `BienBanHop_${m.code}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

