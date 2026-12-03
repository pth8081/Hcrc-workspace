// ==========================================
// KHỐI 17 — "NHÓM QUYỀN ĐẶC BIỆT": 3 cấu hình tách biệt hoàn toàn, cùng đặt chung 1 khối cây quyền vì
// đều là cấu hình "đặc biệt" ngoài khuôn permission thường (checkbox on/off theo user). CÙNG 1 KHUÔN UI
// (đợt nâng cấp lên widget "chọn nhiều thật" — xem renderMultiSelectDropdown() ở core.js): 1 CÀI ĐẶT
// CHUNG toàn hệ thống (không gắn user nào), chỉnh trực tiếp qua 1 ô tìm-kiếm-chọn-nhiều-thật DUY NHẤT
// (gõ tìm, bấm chọn, hiện ngay dạng chip xoá được TRONG CÙNG 1 Ô) + 1 nút "Lưu" — THAY cho khuôn cũ (ô
// tìm-kiếm-chọn-1 (sdd) + nút "Thêm" riêng + danh sách chip riêng bên dưới), vẫn giữ 1 nút "Lưu" duy nhất
// cho từng danh mục:
// 1) workflowParticipatingDepts — ĐÃ THAY bằng workflowParticipatingDeptGroups (10/2026, NHIỀU NHÓM,
//    xem getWorkflowParticipatingDepts(moduleKey) + renderWorkflowParticipatingDeptGroupsWidget() ngay
//    dưới) — mỗi nhóm tự chọn 1 danh sách Phòng Ban RIÊNG + 1 danh sách "Quy Trình Áp Dụng" RIÊNG (module
//    nào chưa nhóm nào chọn vẫn hiện đầy đủ Phòng Ban ở màn "Quy Trình & Phê Duyệt" như hành vi cũ). KHÁC
//    2 danh mục còn lại — dùng 2 widget renderMultiSelectDropdown() lồng bên trong MỖI nhóm (không phải
//    1 widget DUY NHẤT), nên có thêm nút "➕ Thêm Nhóm Đơn Vị Mới" + trạng thái NHÁP cấp danh sách nhóm
//    (_wfDeptGroupsDraft) — vẫn giữ đúng 1 nút "💾 Lưu Cấu Hình" DUY NHẤT cho TOÀN BỘ mọi nhóm.
// 2) vppExcludedJobTitles — danh sách CHỨC DANH không được cấp Văn Phòng Phẩm; user có jobTitle HIỆN
//    TẠI nằm trong danh sách này bị loại khỏi đăng ký + đầu người tính ngân sách VPP (xem
//    isUserVppExcluded() bên dưới). TRƯỚC ĐÂY đây là vppExcludeGroups[] (nhiều nhóm đặt tên tự do, mỗi
//    nhóm mang 1 danh sách chức danh, RIÊNG user còn phải được gán thủ công vào 0..N nhóm ở form Người
//    Dùng) — đổi sang 1 danh sách phẳng vì bước "gán user vào nhóm" không thêm giá trị gì so với so
//    khớp thẳng theo chức danh (2 chức danh giống nhau thì luôn cùng bị loại/không bị loại như nhau,
//    chưa từng có nhu cầu 2 nhóm khác nhau cho cùng 1 chức danh). Dữ liệu vppExcludeGroups[] CŨ đã được
//    di trú 1 lần (gộp toàn bộ jobTitles[] của mọi nhóm) sang vppExcludedJobTitles[] lúc khởi động server
//    (xem migrateVppExcludedJobTitles() ở seedDefaults.js) — key AppData "vppExcludeGroups" + field
//    user.vppExcludeGroupIds vẫn còn nguyên trong CSDL (không xoá) nhưng KHÔNG còn được đọc/ghi ở đâu
//    trong code mới, chỉ còn là dữ liệu tồn đọng vô hại.
// 3) workflowParticipatingPositions (MỚI) — danh mục CẶP (jobTitle, dept) admin tự dựng thủ công, nguồn
//    chọn cho bước duyệt "Theo vị trí" (POSITION mode) ở màn "Quy Trình & Phê Duyệt" (xem
//    module-ngansach.js renderWorkflowTab()/module-itsupport-tier.js renderItPriceTierWorkflowTab()) —
//    ĐỘC LẬP hoàn toàn khỏi DB.users thật đang có (cùng tinh thần 2 danh mục kia, admin có thể cấu hình
//    trước cả khi có ai giữ đúng cặp đó). Nhãn hiển thị "<jobTitle> — <dept>" suy ra TỪ chính cặp (không
//    lưu field label riêng, tránh lệch nếu 1 trong 2 tên gốc đổi chữ về sau).
//
//    KHÁC 2 danh mục kia — KHÔNG dùng renderMultiSelectDropdown() (chọn từ 1 danh sách TÍCH CHÉO có sẵn):
//    BUG THẬT đã sửa (rà soát theo yêu cầu người dùng "chọn chức danh tự ghép phòng đã bị sai... cho tôi
//    tự chọn ghép chức danh vào phòng ban, nếu tôi chỉ chọn chức danh không ghép phòng cũng được, vì đơn
//    giản như chức danh Tổng giám đốc không cần ghép phòng"): TÍCH CHÉO toàn bộ DB.jobTitles × DB.depts
//    sinh ra rất nhiều tổ hợp KHÔNG có thật/vô nghĩa (VD "Nhân viên — Ban Giám Đốc") lẫn vào danh sách
//    chọn, ĐỒNG THỜI không có cách nào chọn 1 chức danh KHÔNG ghép phòng ban (chức danh cấp cao áp dụng
//    chung toàn công ty, VD "Tổng Giám Đốc" — trước đây dept bắt buộc phải có mới khớp được, xem
//    resolvePositionApproverUsernamesClient()/matchesPositionPair()). Đổi sang widget TỰ DỰNG riêng
//    (renderWorkflowParticipatingPositionsWidget() bên dưới): 2 ô gõ-tìm-chọn (sdd*, KHÔNG dùng
//    <datalist> native — xem CLAUDE.md) — "Chức danh" (bắt buộc) + "Phòng ban" (TUỲ CHỌN, để trống = áp
//    dụng cho MỌI phòng ban/đơn vị) — cùng 1 nút "➕ Thêm" ghép đúng 2 giá trị ĐANG GÕ thành 1 cặp mới,
//    thay vì chọn 1 dòng có sẵn từ danh sách tích chéo. `wfPositionPairCatalogItems()` (tích chéo, giữ
//    nguyên không đổi) giờ CHỈ còn dùng làm nguồn FALLBACK cho ô chọn "Theo vị trí" ở màn Quy Trình & Phê
//    Duyệt khi danh mục NÀY còn rỗng (wfPositionPairPickerItems(), hành vi cũ giữ nguyên 100%) — không
//    còn là nguồn cho chính ô XÂY danh mục này nữa.
// ==========================================

// Mã hoá 1 cặp {jobTitle,dept} thành 1 chuỗi "value" DUY NHẤT cho renderMultiSelectDropdown() (widget
// làm việc với value chuỗi phẳng, không biết object lồng) — ký tự phân cách 0x1F (Unit Separator, ASCII
// điều khiển) gần như không bao giờ xuất hiện trong chức danh/tên phòng ban người dùng gõ tay, nên an
// toàn ghép/tách lại mà không cần thêm bước escape nào.
const WF_POSITION_PAIR_SEP = '\u001F';
// LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Hệ Thống/Admin/Cấu Hình", mức Thấp): "gần như không bao giờ
// xuất hiện" KHÔNG phải là "không thể" — 2 ô nhập chức danh/phòng ban ở widget dựng danh mục là ô text
// tự do, dán nhầm nội dung từ file CSV/xuất dữ liệu khác có lẫn ký tự điều khiển 0x1F là ghép/tách sai
// cặp (decodeWfPositionPair() cắt ở dấu phân cách ĐẦU TIÊN -> jobTitle/dept lệch hẳn, và cặp lưu ra
// AppData cũng sai). Làm sạch chính giá trị TRƯỚC khi ghép (áp ngay trong encode, dùng chung cho mọi
// nơi gọi) thay vì thêm 1 lớp escape/unescape mới.
function stripWfPositionPairSep(value) {
  return String(value == null ? '' : value).split(WF_POSITION_PAIR_SEP).join('');
}
function encodeWfPositionPair(pair) {
  return `${stripWfPositionPairSep(pair.jobTitle)}${WF_POSITION_PAIR_SEP}${stripWfPositionPairSep(pair.dept)}`;
}
function decodeWfPositionPair(value) {
  const idx = String(value == null ? '' : value).indexOf(WF_POSITION_PAIR_SEP);
  if (idx < 0) return null;
  return { jobTitle: value.slice(0, idx), dept: value.slice(idx + 1) };
}
// dept RỖNG (chức danh không ghép phòng ban, VD "Tổng Giám Đốc") -> nhãn chỉ còn tên chức danh, không
// còn dấu "—" thừa — xem chú thích đầy đủ ở renderWorkflowParticipatingPositionsWidget() bên dưới.
function wfPositionPairLabel(pair) {
  return pair.dept ? `${pair.jobTitle} — ${pair.dept}` : pair.jobTitle;
}

// getWorkflowParticipatingDepts(moduleKey) — 10/2026, đổi từ 1 danh sách phẳng
// (DB.workflowParticipatingDepts, đã NGỪNG đọc) sang NHIỀU NHÓM (DB.workflowParticipatingDeptGroups,
// xem defaults.js): mỗi nhóm mang 1 danh sách Phòng Ban RIÊNG + 1 danh sách "Quy Trình Áp Dụng" RIÊNG
// (`moduleKeys`, khớp key của WF_MODULE_CONFIG — module-workflow.js). `moduleKey` là module ĐANG XEM ở
// màn "Quy Trình & Phê Duyệt"/"⚡ Áp Dụng Nhanh" (4 điểm gọi: module-itsupport-tier.js x2,
// module-ngansach.js, module-workflow.js collectQuickApplyUnconfiguredTargets() — đều đã có sẵn đúng
// module đang xét trong tay). Module NÀO đã được 1 nhóm claim (moduleKeys chứa đúng key đó) -> CHỈ hiện
// depts của nhóm đó; module CHƯA nhóm nào claim (kể cả khi không truyền moduleKey) -> hiện đầy đủ
// DB.depts như hành vi cũ, không đổi gì. saveWorkflowParticipatingDeptGroups() (bên dưới) đã chặn lưu
// nếu 1 module bị 2 nhóm cùng chọn nên .find() ở đây luôn khớp tối đa 1 nhóm.
function getWorkflowParticipatingDepts(moduleKey) {
  const groups = DB.workflowParticipatingDeptGroups || [];
  const group = moduleKey ? groups.find(g => (g.moduleKeys || []).includes(moduleKey)) : null;
  return group ? (group.depts || []) : DB.depts;
}

// Danh mục "Vị Trí Tham Gia Quy Trình" (mảng {jobTitle,dept}) — nguồn cho ô chọn "Theo vị trí" ở màn
// Quy Trình & Phê Duyệt (module-ngansach.js/module-itsupport-tier.js).
function getWorkflowParticipatingPositions() {
  return DB.workflowParticipatingPositions || [];
}

// ============ Đơn Vị Tham Gia Quy Trình (workflowParticipatingDeptGroups, NHIỀU NHÓM) ============
// Mỗi nhóm = 1 thẻ trong #workflowParticipatingDeptGroupsWrap, mang 2 widget renderMultiSelectDropdown()
// riêng (Phòng Ban + Quy Trình Áp Dụng) + 1 ô nhập tên. _wfDeptGroupsDraft là bản NHÁP đang sửa (tách
// khỏi DB.workflowParticipatingDeptGroups) để Thêm/Xoá nhóm không đụng dữ liệu gốc cho tới khi bấm
// "💾 Lưu Cấu Hình" — CHỈ 1 nút Lưu DUY NHẤT cho TOÀN BỘ mọi nhóm (đúng yêu cầu người dùng), khác các
// khối 17 sibling (mỗi cái chỉ 1 mảng phẳng, không cần khái niệm "nháp cấp danh sách nhóm").
let _wfDeptGroupsDraft = null;
let _wfDeptGroupIdSeq = 0;

function wfModuleKeyOptions() {
  return Object.entries(WF_MODULE_CONFIG).map(([key, cfg]) => ({ value: key, label: cfg.label }));
}

function renderWorkflowParticipatingDeptGroupsWidget() {
  _wfDeptGroupsDraft = (DB.workflowParticipatingDeptGroups || []).map(g => ({
    id: g.id, name: g.name || '', depts: [...(g.depts || [])], moduleKeys: [...(g.moduleKeys || [])]
  }));
  renderWfDeptGroupsList();
}

function renderWfDeptGroupsList() {
  const wrap = document.getElementById('workflowParticipatingDeptGroupsWrap');
  if (!wrap) return;
  if (!_wfDeptGroupsDraft.length) {
    wrap.innerHTML = '<p class="text-[11px] text-gray-400 italic mb-2">Chưa có nhóm đơn vị nào — mọi quy trình ở màn "Quy Trình & Phê Duyệt" đang hiện đầy đủ Danh Mục Phòng Ban.</p>';
    return;
  }
  wrap.innerHTML = _wfDeptGroupsDraft.map(g => `
    <div class="border rounded-lg p-3 bg-white mb-3">
      <div class="flex items-center justify-between gap-2 mb-2">
        <input type="text" value="${escapeHtml(g.name)}" placeholder="Tên nhóm..." data-op-input="wfDeptGroupSetName" data-arg0="${escapeHtml(g.id)}" data-arg-value="1"
          class="font-bold text-sm border-b border-dashed flex-1 px-1 py-0.5 focus:outline-none focus:border-emerald-500">
        <button type="button" data-op="wfDeptGroupRemove" data-arg0="${escapeHtml(g.id)}" class="text-red-500 text-[11px] font-bold hover:text-red-700 whitespace-nowrap">🗑️ Xoá Nhóm</button>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <div class="text-[10px] font-semibold text-gray-500 mb-1">📌 Phòng Ban/Siêu Thị Trong Nhóm</div>
          <div id="wfDeptGroupDepts_${escapeHtml(g.id)}" class="border rounded p-2 bg-gray-50"></div>
        </div>
        <div>
          <div class="text-[10px] font-semibold text-gray-500 mb-1">⚙️ Quy Trình Áp Dụng</div>
          <div id="wfDeptGroupModules_${escapeHtml(g.id)}" class="border rounded p-2 bg-gray-50"></div>
        </div>
      </div>
    </div>
  `).join('');
  _wfDeptGroupsDraft.forEach(g => {
    // Nối thêm DB.stores vào danh sách lựa chọn (12/2026, yêu cầu người dùng: "cho bộ lọc của các siêu
    // thị vào đây để tôi add siêu thị vào quy trình... nếu sau này có siêu thị nào muốn đưa vào quy
    // trình xử lý cùng HO") — TRƯỚC đây ô này CHỈ liệt DB.depts, không cách nào thêm 1 siêu thị vào
    // nhóm để nó cùng tham gia 1/nhiều quy trình với các phòng ban HO. Hạ tầng cascade xoá/đổi tên đã
    // sẵn sàng từ trước (deleteStore()/cascadeStoreRename() ở module-admin.js/lib/catalogRename.js ĐÃ
    // dọn/cascade workflowParticipatingDeptGroups[].depts[] cho CẢ tên siêu thị, không chỉ phòng ban) —
    // chỉ thiếu đúng 1 chỗ này chưa đưa Danh Mục Siêu Thị vào nguồn chọn. Đúng khuôn
    // vppParticipatingDeptsMultiSelect ("Phòng Ban Tham Gia VPP") đã làm trước đó.
    renderMultiSelectDropdown(`wfDeptGroupDepts_${g.id}`, [...DB.depts, ...DB.stores], g.depts, {
      placeholder: '🔍 Tìm phòng ban/siêu thị để thêm...',
      emptyText: 'Chưa thêm phòng ban/siêu thị nào cho nhóm này.'
    });
    renderMultiSelectDropdown(`wfDeptGroupModules_${g.id}`, wfModuleKeyOptions(), g.moduleKeys, {
      placeholder: '🔍 Tìm quy trình để thêm...',
      emptyText: 'Chưa chọn quy trình nào — nhóm này chưa áp dụng cho quy trình nào ở màn Quy Trình & Phê Duyệt.',
      chipClass: 'bg-violet-100 text-violet-700', hoverClass: 'hover:bg-violet-50'
    });
  });
}

function wfDeptGroupSetName(groupId, name) {
  const g = (_wfDeptGroupsDraft || []).find(x => x.id === groupId);
  if (g) g.name = name;
}

function addWorkflowParticipatingDeptGroup() {
  if (!_wfDeptGroupsDraft) _wfDeptGroupsDraft = [];
  _wfDeptGroupsDraft.push({ id: `local_${Date.now()}_${_wfDeptGroupIdSeq++}`, name: `Nhóm ${_wfDeptGroupsDraft.length + 1}`, depts: [], moduleKeys: [] });
  renderWfDeptGroupsList();
}

function wfDeptGroupRemove(groupId) {
  if (!confirm('⚠️ Xoá nhóm này khỏi bản nháp đang sửa? Bấm "💾 Lưu Cấu Hình" mới thực sự ghi lại — huỷ ngang (đổi tab/F5) trước khi lưu sẽ KHÔNG mất gì.')) return;
  _wfDeptGroupsDraft = _wfDeptGroupsDraft.filter(g => g.id !== groupId);
  renderWfDeptGroupsList();
}

async function saveWorkflowParticipatingDeptGroups() {
  const next = (_wfDeptGroupsDraft || []).map(g => ({
    id: g.id,
    name: (g.name || '').trim() || 'Nhóm chưa đặt tên',
    depts: getMultiSelectValues(`wfDeptGroupDepts_${g.id}`),
    moduleKeys: getMultiSelectValues(`wfDeptGroupModules_${g.id}`)
  }));

  // Validation: 1 quy trình CHỈ được thuộc đúng 1 nhóm — chặn lưu nếu phát hiện trùng (nhóm nào đứng
  // TRƯỚC trong mảng sẽ thắng ở getWorkflowParticipatingDepts() nếu để lọt, rất dễ gây nhầm lẫn cho
  // admin vì UI không có cách nào thể hiện rõ "nhóm nào thắng").
  const seenAt = new Map();
  for (const g of next) {
    for (const mk of g.moduleKeys) {
      if (seenAt.has(mk)) {
        const label = (WF_MODULE_CONFIG[mk] || {}).label || mk;
        return alert(`⛔ Quy trình "${label}" đang được chọn ở CẢ 2 nhóm ("${seenAt.get(mk)}" và "${g.name}") — mỗi quy trình chỉ được thuộc đúng 1 nhóm. Vui lòng bỏ bớt ở 1 trong 2 nhóm rồi lưu lại.`);
      }
      seenAt.set(mk, g.name);
    }
  }

  const snapshot = JSON.parse(JSON.stringify(DB.workflowParticipatingDeptGroups || []));
  DB.workflowParticipatingDeptGroups = next;
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả, snapshot đã có sẵn ở trên.
  const saved = await syncStorage('workflowParticipatingDeptGroups', { baseline: snapshot });
  if (!saved) {
    DB.workflowParticipatingDeptGroups = snapshot;
    renderWorkflowParticipatingDeptGroupsWidget();
    return;
  }
  logSystemAction('USER_MGM', 'SAVE_WORKFLOW_DEPT_GROUPS', `Cập nhật ${next.length} nhóm Đơn Vị Tham Gia Quy Trình`, 'SUCCESS');
  alert('✅ Đã lưu Đơn Vị Tham Gia Quy Trình.');
  renderWorkflowParticipatingDeptGroupsWidget();
}

// ============ Phím Tắt PWA (DB.pwaShortcutModules) ============
// Bản sao thủ công của PWA_SHORTCUT_CATALOG ở server/routes/pwaManifest.js — 2 nơi phải sửa cùng lúc
// nếu thêm/bớt module/màn con (client chỉ dùng danh mục này để vẽ checkbox, server mới là nơi thật sự
// build manifest shortcuts[]). Key "module:subTab" mở thẳng đúng màn con (khớp giá trị setXSubTab()),
// xem giải thích đầy đủ ở comment PWA_SHORTCUT_CATALOG trong routes/pwaManifest.js.
const PWA_SHORTCUT_CATALOG_CLIENT = {
  approvalHub: 'Phê Duyệt', doc: 'Tài Liệu', submission: 'Văn Bản Trình', task: 'Công Việc',
  'contract:APPROVAL': 'Hợp Đồng - Phê Duyệt', 'contract:MANAGE': 'Hợp Đồng - Quản Lý HĐ & Giấy Phép',
  minutes: 'Biên Bản Họp',
  'internal:NEWS': 'Nhịp Sống HCRC', 'internal:TRAINING': 'Đào Tạo', 'internal:RECRUITMENT': 'Tuyển Dụng',
  'internal:SHARE': 'Góc Chia Sẻ',
  meeting: 'Phòng Họp', car: 'Đăng Ký Xe', vpp: 'Văn Phòng Phẩm', uniform: 'Đồng Phục', license: 'Giấy Phép',
  'office:MUA_BAN': 'Tổng Hợp - Mua Bán', 'office:SUA_CHUA': 'Tổng Hợp - Sửa Chữa',
  'office:PAYMENT': 'Thanh Toán',
  budget: 'Ngân Sách',
  'vanHanh:ORDERS': 'Vận Hành - Phê Duyệt Đơn Hàng', 'vanHanh:STORE_OPEN': 'QLDA - Mở Mới Siêu Thị',
  'vanHanh:REPAIR': 'QLDA - Sửa Chữa Siêu Thị',
  'itSupport:PRICE': 'Hỗ Trợ IT - Phê Duyệt Giá', 'itSupport:TICKET': 'Hỗ Trợ IT - Hỗ Trợ Yêu Cầu',
  periodicReport: 'Báo Cáo Định Kỳ', reports: 'Báo Cáo'
};
const PWA_SHORTCUT_MAX = 4;

function renderPwaShortcutCheckboxes() {
  const wrap = document.getElementById('pwaShortcutChecklist');
  if (!wrap) return;
  const selected = new Set(DB.pwaShortcutModules || []);
  wrap.innerHTML = Object.entries(PWA_SHORTCUT_CATALOG_CLIENT).map(([key, label]) => `
    <label class="flex items-center gap-1.5 text-gray-700 cursor-pointer">
      <input type="checkbox" class="pwa-shortcut-cb" value="${escapeHtml(key)}" ${selected.has(key) ? 'checked' : ''} data-op-change="enforcePwaShortcutMax" data-arg-el="0">
      <span>${escapeHtml(label)}</span>
    </label>
  `).join('');
}

// Chặn ngay khi tick quá 4 — không đợi tới lúc bấm Lưu mới báo lỗi, vì hầu hết launcher Android chỉ
// hiện được tối đa 4 phím tắt dù khai nhiều hơn (xem MAX_SHORTCUTS ở routes/pwaManifest.js).
function enforcePwaShortcutMax(changedCb) {
  const checked = [...document.querySelectorAll('.pwa-shortcut-cb:checked')];
  if (checked.length > PWA_SHORTCUT_MAX) {
    changedCb.checked = false;
    alert(`⛔ Chỉ chọn được tối đa ${PWA_SHORTCUT_MAX} phím tắt (hầu hết điện thoại Android chỉ hiện được từng đó).`);
  }
}

async function savePwaShortcutModules() {
  const checked = [...document.querySelectorAll('.pwa-shortcut-cb:checked')].map(cb => cb.value);
  const snapshot = [...(DB.pwaShortcutModules || [])];
  DB.pwaShortcutModules = checked;
  const saved = await syncStorage('pwaShortcutModules', { silent: true, baseline: snapshot });
  if (!saved) {
    DB.pwaShortcutModules = snapshot;
    renderPwaShortcutCheckboxes();
    return alert('⛔ Không thể lưu Phím Tắt PWA — vui lòng thử lại.');
  }
  logSystemAction('USER_MGM', 'SAVE_PWA_SHORTCUTS', `Cập nhật Phím Tắt PWA (${checked.length} module)`, 'SUCCESS');
  alert('✅ Đã lưu Phím Tắt PWA.');
}

// Người ĐĂNG KÝ được uỷ quyền theo phòng ban (checkbox "Người đăng ký" khối 12 cây phân quyền) — tách
// riêng khỏi isUserVppExcluded() bên dưới: "excluded" = không thuộc diện ĐƯỢC CẤP văn phòng phẩm (theo
// chức danh), còn đây = không được phép LÀ NGƯỜI ĐĂNG KÝ cho phòng (theo uỷ quyền), 2 điều kiện độc lập.
function canRegisterVpp(user) {
  return !!(user?.perms?.admin || user?.perms?.vppRegisterCreate);
}

// vppRegisterableDepts(user) (12/2026, "đăng ký hộ phòng ban khác") — danh sách phòng ban user này được
// phép CHỌN khi đăng ký VPP: LUÔN gồm phòng của chính mình (user.dept — hành vi gốc, không cần quyền gì
// thêm, xem scopeAllows()/vppRegistrations ở lib/createValidation.js) CỘNG THÊM các phòng user được cấp
// qua quyền vppRegisterOtherDept ({all:true} = toàn bộ DB.depts, hoặc {depts:[...]} = đúng danh sách đã
// tích chọn). Trả về mảng ĐÃ LỌC trùng, dùng để render dropdown ở renderVppRegPeriodOptions()
// (module-vpp.js) — dropdown chỉ hiện khi mảng này có >1 phần tử (có quyền đăng ký hộ thật sự).
function vppRegisterableDepts(user) {
  const ownDept = user?.dept;
  const scope = user?.perms?.vppRegisterOtherDept || {};
  const extra = user?.perms?.admin || scope.all ? (DB.depts || []) : (Array.isArray(scope.depts) ? scope.depts : []);
  const set = new Set();
  if (ownDept) set.add(ownDept);
  extra.forEach(d => { if (d) set.add(d); });
  return Array.from(set);
}

// ============ Nhóm Không Cấp Văn Phòng Phẩm (vppExcludedJobTitles) ============
function isUserVppExcluded(user) {
  return !!(user?.jobTitle && (DB.vppExcludedJobTitles || []).includes(user.jobTitle));
}

function renderVppExcludedJobTitlesWidget() {
  renderMultiSelectDropdown('vppExcludedJobTitlesMultiSelect', DB.jobTitles, DB.vppExcludedJobTitles || [], {
    placeholder: '🔍 Tìm chức danh để thêm...',
    emptyText: 'Chưa thêm chức danh nào — để trống thì mọi chức danh đều được cấp Văn Phòng Phẩm bình thường.'
  });
}

async function saveVppExcludedJobTitles() {
  const next = getMultiSelectValues('vppExcludedJobTitlesMultiSelect');
  const snapshot = [...(DB.vppExcludedJobTitles || [])];
  DB.vppExcludedJobTitles = next;
  const saved = await syncStorage('vppExcludedJobTitles', { baseline: snapshot });
  if (!saved) {
    DB.vppExcludedJobTitles = snapshot;
    renderVppExcludedJobTitlesWidget();
    return;
  }
  logSystemAction('USER_MGM', 'SAVE_VPP_EXCLUDED_JOB_TITLES', `Cập nhật danh sách Nhóm Không Cấp Văn Phòng Phẩm (${next.length} chức danh)`, 'SUCCESS');
  alert('✅ Đã lưu danh sách chức danh.');
}

// ============ Phòng Ban Tham Gia VPP (vppParticipatingDepts, 11/2026) ============
// Báo cáo người dùng (kèm ảnh chụp): bảng "Nhân sự theo phòng ban" lúc Tạo Kỳ Đăng Ký Mới hiện TOÀN BỘ
// DB.depts, kể cả phòng không bao giờ phát sinh đăng ký VPP (VD "Ban Tổng Giám Đốc" luôn 0 nhân sự) —
// gây rác/khó chọn khi danh mục Phòng Ban có nhiều mục. CÙNG KHUÔN vppExcludedJobTitles ngay trên (mảng
// chuỗi phẳng, KHÔNG dùng "nhiều nhóm" như workflowParticipatingDeptGroups vì VPP chỉ cần ĐÚNG 1 danh
// sách CHUNG, không có khái niệm "mỗi nhóm áp dụng 1 module khác nhau"). Rỗng (mặc định) = hiện đủ toàn
// bộ DB.depts như hành vi cũ — xem vppParticipatingDeptsList() ở module-vpp.js.
//
// SỬA 11/2026 (ĐỢT 2, theo yêu cầu người dùng "cho phép lọc thêm cả siêu thị nữa để add vào ds được cấp
// phát vpp"): nhân sự thuộc Siêu Thị (posType='STORE') có `user.dept` = ĐÚNG mã/tên siêu thị họ thuộc về
// (xem `s.storeCode === user.dept` ở module-checklist.js, cùng quy ước toàn hệ thống) — KHÔNG nằm trong
// Danh Mục Phòng Ban (DB.depts) nên trước đây KHÔNG CÓ CÁCH NÀO thêm 1 siêu thị cụ thể vào danh sách
// tham gia VPP (ô tìm-chọn chỉ liệt DB.depts). Nối thêm DB.stores vào danh sách lựa chọn — admin giờ
// chọn được CẢ phòng ban LẪN siêu thị vào cùng 1 danh sách phẳng duy nhất (vppParticipatingDeptsList()
// dùng ĐÚNG field `dept` để đối chiếu nhân sự nên không cần phân biệt "là phòng ban hay siêu thị" ở bất
// kỳ đâu khác — chỉ cần xuất hiện ở đây là đủ điều kiện vào bảng "Nhân sự theo phòng ban" lúc tạo kỳ).
function renderVppParticipatingDeptsWidget() {
  renderMultiSelectDropdown('vppParticipatingDeptsMultiSelect', [...DB.depts, ...DB.stores], DB.vppParticipatingDepts || [], {
    placeholder: '🔍 Tìm phòng ban/siêu thị để thêm...',
    emptyText: 'Chưa chọn phòng ban/siêu thị nào — để trống thì bảng "Nhân sự theo phòng ban" lúc Tạo Kỳ Đăng Ký vẫn hiện ĐỦ toàn bộ Danh Mục Phòng Ban như trước (KHÔNG tự thêm siêu thị nào).'
  });
}

async function saveVppParticipatingDepts() {
  const next = getMultiSelectValues('vppParticipatingDeptsMultiSelect');
  const snapshot = [...(DB.vppParticipatingDepts || [])];
  DB.vppParticipatingDepts = next;
  const saved = await syncStorage('vppParticipatingDepts', { baseline: snapshot });
  if (!saved) {
    DB.vppParticipatingDepts = snapshot;
    renderVppParticipatingDeptsWidget();
    return;
  }
  logSystemAction('USER_MGM', 'SAVE_VPP_PARTICIPATING_DEPTS', `Cập nhật danh sách Phòng Ban/Siêu Thị Tham Gia VPP (${next.length} mục)`, 'SUCCESS');
  alert('✅ Đã lưu danh sách phòng ban/siêu thị.');
}

// ============ Vị Trí Tham Gia Quy Trình (workflowParticipatingPositions, MỚI) ============
// "items" của Ô SỬA DANH MỤC (renderWorkflowParticipatingPositionsWidget() ngay dưới, khối 17) = TÍCH
// CHÉO TOÀN BỘ DB.jobTitles × DB.depts (mỗi tổ hợp 1 dòng "<jobTitle> — <dept>") — đây là nơi admin
// DỰNG danh mục nên luôn phải thấy MỌI tổ hợp có thể chọn, không được tự giới hạn theo chính danh mục
// đang xây (nếu không sẽ không bao giờ thêm được cặp MỚI ngoài những gì đã chọn từ trước).
function wfPositionPairCatalogItems() {
  const pairs = [];
  (DB.jobTitles || []).forEach(jt => {
    (DB.depts || []).forEach(d => pairs.push({ jobTitle: jt, dept: d }));
  });
  // BUG THẬT đã sửa (rà soát theo yêu cầu người dùng "gán chức danh Giám Đốc Siêu Thị thì mặc định
  // giám đốc ST nào phê duyệt trên luồng của siêu thị đó" — kiểm tra thấy KHÔNG đúng như vậy): tài
  // khoản Siêu Thị dùng 2 danh mục RIÊNG, TÁCH HẲN khỏi DB.jobTitles/DB.depts — chức danh từ
  // DB.storeJobTitles ({label}[], xem populateUserJobTitleOptions() ở core.js, ô "Chức Danh" khi
  // posType=STORE) và phòng ban/đơn vị từ DB.stores (KHÔNG phải DB.depts, xem ô "uStore" ở core.js) —
  // nên "Giám Đốc Siêu Thị" (chỉ tồn tại trong DB.storeJobTitles) trước đây KHÔNG BAO GIỜ ghép được với
  // bất kỳ siêu thị cụ thể nào ở đây (DB.depts không chứa tên siêu thị): ô chọn "Theo vị trí" hoàn toàn
  // THIẾU vị trí Siêu Thị, khiến admin không thể cấu hình đúng ý muốn ("Giám Đốc Siêu Thị — Siêu Thị A"
  // không phải là 1 lựa chọn có thật). Chỉ ghép chức danh Siêu Thị VỚI phòng ban Siêu Thị (không lai
  // chéo với DB.jobTitles/DB.depts thường — 1 "Giám Đốc Siêu Thị — Phòng Kế Toán" vô nghĩa) — mirror
  // đúng ranh giới 2 catalog tách biệt đã có sẵn (populateUserJobTitleOptions()/uStore ở core.js).
  (DB.storeJobTitles || []).forEach(t => {
    (DB.stores || []).forEach(s => pairs.push({ jobTitle: t.label, dept: s }));
  });
  // Vị Trí Làm Việc TỰ THÊM (10/2026, VD "Kho") — cùng ranh giới như HO/Siêu Thị ở trên: chỉ ghép chức
  // danh RIÊNG của Vị Trí đó với địa điểm RIÊNG của chính Vị Trí đó (xem getPosTypeJobTitles()/
  // getPosTypeLocations() ở core.js), không lai chéo sang HO/Siêu Thị/Vị Trí khác.
  (DB.positionTypes || []).filter(t => !t.builtin).forEach(t => {
    getPosTypeJobTitles(t.key).forEach(jt => {
      getPosTypeLocations(t.key).forEach(d => pairs.push({ jobTitle: jt, dept: d }));
    });
  });
  return pairs.map(pair => ({ value: encodeWfPositionPair(pair), label: wfPositionPairLabel(pair) }));
}

// BUG THẬT đã sửa: ô "Theo vị trí" ở màn Quy Trình & Phê Duyệt (module-ngansach.js/
// module-itsupport-tier.js renderXxxWorkflowTab()) trước đây gọi THẲNG wfPositionPairCatalogItems() ở
// trên — tức luôn hiện TOÀN BỘ tổ hợp chức danh×phòng ban, bỏ qua hẳn danh mục
// workflowParticipatingPositions mà admin đã cấu hình ở khối 17 (dù phần chú thích UI — xem
// public/index.html khối 17 — nói rõ đây CHÍNH LÀ nguồn chọn cho "Theo vị trí"). Hàm RIÊNG này mới là
// nguồn đúng cho ô chọn ở màn Quy Trình & Phê Duyệt: danh mục RỖNG (chưa cấu hình gì) vẫn hiện đủ toàn
// bộ tổ hợp như hành vi cũ (không phá vỡ cấu hình đã có từ trước khi tính năng danh mục này ra đời,
// cùng quy ước với getWorkflowParticipatingDepts() — sibling cùng khối 17); danh mục CÓ ít nhất 1 cặp
// thì CHỈ hiện đúng các cặp đã thêm.
function wfPositionPairPickerItems() {
  const catalog = (DB.workflowParticipatingPositions && DB.workflowParticipatingPositions.length)
    ? DB.workflowParticipatingPositions
    : null;
  return catalog ? catalog.map(pair => ({ value: encodeWfPositionPair(pair), label: wfPositionPairLabel(pair) })) : wfPositionPairCatalogItems();
}

// Nguồn gợi ý (sdd*, KHÔNG ép buộc — gõ tự do vẫn thêm được, cùng tinh thần mọi ô sdd* khác trong hệ
// thống) cho 2 ô gõ-tìm-chọn của widget builder bên dưới — CẢ chức danh/phòng ban văn phòng LẪN Siêu Thị
// (DB.storeJobTitles/DB.stores), vì builder cho phép admin TỰ GHÉP bất kỳ chức danh nào với bất kỳ phòng
// ban nào (khác wfPositionPairCatalogItems() ở trên — hàm ĐÓ tích chéo có kiểm soát ranh giới 2 nhóm cho
// mục đích khác, ô chọn "Theo vị trí" khi danh mục này còn rỗng).
function wfPosBuilderJobTitleOptions() {
  const customJobTitles = (DB.positionTypes || []).filter(t => !t.builtin).flatMap(t => getPosTypeJobTitles(t.key));
  return [...new Set([...(DB.jobTitles || []), ...(DB.storeJobTitles || []).map(t => t.label), ...customJobTitles])];
}
function wfPosBuilderDeptOptions() {
  const customLocations = (DB.positionTypes || []).filter(t => !t.builtin).flatMap(t => getPosTypeLocations(t.key));
  return [...new Set([...(DB.depts || []), ...(DB.stores || []), ...customLocations])];
}

function renderWfPositionBuilderChips() {
  const container = document.getElementById('workflowParticipatingPositionsMultiSelect');
  const chipsEl = container && container.querySelector('[data-wfpos-chips]');
  if (!container || !chipsEl || !container._wfposSelected) return;
  const values = [...container._wfposSelected];
  chipsEl.innerHTML = values.map(value => {
    const pair = decodeWfPositionPair(value);
    const lbl = pair ? wfPositionPairLabel(pair) : value;
    return `
      <span class="inline-flex items-center gap-1 bg-rose-100 text-rose-700 rounded-full px-2 py-0.5 text-[11px]">
        ${escapeHtml(lbl)}
        <button type="button" data-op="removeWfPositionPairFromBuilder" data-arg0="${escapeHtml(value)}" class="font-bold hover:text-rose-900">×</button>
      </span>
    `;
  }).join('') || '<span class="text-gray-400 italic text-[11px]">Chưa thêm vị trí nào — bước duyệt "Theo vị trí" sẽ không có vị trí nào để chọn cho tới khi thêm ở đây.</span>';
}

function renderWorkflowParticipatingPositionsWidget() {
  const container = document.getElementById('workflowParticipatingPositionsMultiSelect');
  if (!container) return;
  container._wfposSelected = new Set((DB.workflowParticipatingPositions || []).map(encodeWfPositionPair));
  container.innerHTML = `
    <div data-wfpos-chips class="flex flex-wrap gap-1 mb-2"></div>
    <div class="flex flex-wrap items-end gap-2">
      <div class="flex-1 min-w-[180px]">
        <label class="block text-[10px] font-semibold text-gray-500 mb-0.5">Chức danh</label>
        <input type="text" id="wfPosBuilderJobTitle" placeholder="🔍 Gõ tìm/nhập chức danh..." autocomplete="off"
          class="w-full border p-1.5 rounded text-[11px]" data-sdd-list="wfPosBuilderJobTitleDatalist">
        <div id="wfPosBuilderJobTitleDatalist" class="hidden sdd-dropdown" data-sdd-dropdown></div>
      </div>
      <div class="flex-1 min-w-[180px]">
        <label class="block text-[10px] font-semibold text-gray-500 mb-0.5">Phòng ban (tuỳ chọn — để trống nếu chức danh này áp dụng cho MỌI phòng ban/đơn vị, VD "Tổng Giám Đốc")</label>
        <input type="text" id="wfPosBuilderDept" placeholder="🔍 Gõ tìm/nhập phòng ban (để trống = không ghép)..." autocomplete="off"
          class="w-full border p-1.5 rounded text-[11px]" data-sdd-list="wfPosBuilderDeptDatalist">
        <div id="wfPosBuilderDeptDatalist" class="hidden sdd-dropdown" data-sdd-dropdown></div>
      </div>
      <button type="button" data-op="addWfPositionPairFromBuilder" class="bg-cyan-700 text-white px-3 py-1.5 rounded text-[11px] font-bold hover:bg-cyan-800 whitespace-nowrap">➕ Thêm</button>
    </div>
  `;
  sddSetOptions('wfPosBuilderJobTitleDatalist', wfPosBuilderJobTitleOptions());
  sddSetOptions('wfPosBuilderDeptDatalist', wfPosBuilderDeptOptions());
  renderWfPositionBuilderChips();
}

function addWfPositionPairFromBuilder() {
  const container = document.getElementById('workflowParticipatingPositionsMultiSelect');
  if (!container || !container._wfposSelected) return;
  const jobTitleInput = document.getElementById('wfPosBuilderJobTitle');
  const deptInput = document.getElementById('wfPosBuilderDept');
  // stripWfPositionPairSep(): loại ký tự phân cách 0x1F ngay từ giá trị người dùng gõ/dán vào (xem chú
  // thích ở WF_POSITION_PAIR_SEP) — không để 1 ký tự điều khiển dán nhầm phá cấu trúc ghép cặp.
  const jobTitle = stripWfPositionPairSep(jobTitleInput?.value || '').trim();
  const dept = stripWfPositionPairSep(deptInput?.value || '').trim();
  if (!jobTitle) return alert('⛔ Vui lòng chọn/nhập Chức Danh trước khi thêm.');
  const value = encodeWfPositionPair({ jobTitle, dept });
  if (container._wfposSelected.has(value)) {
    alert('⚠️ Vị trí này đã có trong danh sách.');
  } else {
    container._wfposSelected.add(value);
    renderWfPositionBuilderChips();
  }
  jobTitleInput.value = '';
  deptInput.value = '';
  jobTitleInput.focus();
}

function removeWfPositionPairFromBuilder(value) {
  const container = document.getElementById('workflowParticipatingPositionsMultiSelect');
  if (!container || !container._wfposSelected) return;
  container._wfposSelected.delete(value);
  renderWfPositionBuilderChips();
}

async function saveWorkflowParticipatingPositions() {
  const container = document.getElementById('workflowParticipatingPositionsMultiSelect');
  const next = [...(container?._wfposSelected || [])].map(decodeWfPositionPair).filter(Boolean);
  const snapshot = (DB.workflowParticipatingPositions || []).map(p => ({ ...p }));
  DB.workflowParticipatingPositions = next;
  const saved = await syncStorage('workflowParticipatingPositions', { baseline: snapshot, arrayKeyFn: encodeWfPositionPair });
  if (!saved) {
    DB.workflowParticipatingPositions = snapshot;
    renderWorkflowParticipatingPositionsWidget();
    return;
  }
  logSystemAction('USER_MGM', 'SAVE_WORKFLOW_POSITIONS', `Cập nhật danh mục Vị Trí Tham Gia Quy Trình (${next.length} vị trí)`, 'SUCCESS');
  alert('✅ Đã lưu danh mục Vị Trí Tham Gia Quy Trình.');
}

// ============ Tải Mẫu / Nhập / Xuất Excel cho workflowParticipatingPositions ============
// BESPOKE — KHÔNG đăng ký vào OBJECT_CATALOG_EXCEL_CONFIG (core.js): registry đó + computeObjectCatalogMerge()
// giả định luôn có 1 `matchKey` đơn trị để "cập nhật nếu trùng / thêm nếu không trùng", nhưng danh mục này
// là CẶP (jobTitle,dept) và hành vi Nhập Excel đúng ý muốn là THAY THẾ TOÀN BỘ (giống hệt
// saveWorkflowParticipatingPositions() ở trên), không phải gộp-thêm — xem chú thích đầy đủ tại entry
// `workflowParticipatingPositions` ở lib/objectCatalogImport.js (server, nguồn xác thực cột). 2 route
// generic /api/admin/object-catalog/workflowParticipatingPositions/import-template|parse-import vẫn dùng
// lại được nguyên vẹn (route không đòi hỏi gì về matchKey) — chỉ phần ÁP DỤNG kết quả ở client là viết
// riêng, gọi thẳng fetch() thay vì onObjectCatalogImportFileChange()/confirmObjectCatalogImport() chung.

// dedupeWfPositionPairs(items) — loại trùng CẶP (jobTitle,dept) không phân biệt hoa/thường/khoảng trắng
// thừa, GIỮ DÒNG XUẤT HIỆN ĐẦU TIÊN (cùng tinh thần normalizeText() ở lib/objectCatalogImport.js phía
// server) — hàm THUẦN (không đụng DB/DOM) để test độc lập được. Dùng khi áp dụng kết quả Nhập Excel danh
// mục này (xem confirmWfPositionImport() bên dưới).
function dedupeWfPositionPairs(items) {
  const seen = new Set();
  const deduped = [];
  let duplicateCount = 0;
  (items || []).forEach(it => {
    const jobTitle = String(it?.jobTitle ?? '').trim();
    if (!jobTitle) return; // chức danh rỗng: đã bị chặn ở bước parse server (cột bắt buộc), phòng hờ thêm
    const dept = String(it?.dept ?? '').trim();
    const key = `${jobTitle.toLowerCase().replace(/\s+/g, ' ')}\u0000${dept.toLowerCase().replace(/\s+/g, ' ')}`;
    if (seen.has(key)) { duplicateCount++; return; }
    seen.add(key);
    deduped.push({ jobTitle, dept });
  });
  return { deduped, duplicateCount };
}

async function downloadWfPositionTemplate() {
  await downloadFileFromServerGet('/api/admin/object-catalog/workflowParticipatingPositions/import-template', 'Mau_ChucDanhThamGiaQuyTrinh.xlsx');
}

async function exportWfPositionExcel() {
  const columns = [
    { key: 'jobTitle', header: 'Chức Danh' },
    { key: 'dept', header: 'Phòng Ban (để trống = mọi phòng ban)' }
  ];
  const rows = (DB.workflowParticipatingPositions || []).map(p => ({ jobTitle: p.jobTitle || '', dept: p.dept || '' }));
  await downloadXlsxFromServer('DanhMuc_ChucDanhThamGiaQuyTrinh.xlsx', 'Chức Danh Tham Gia Quy Trình', columns, rows);
}

// Preview đang dở dang của lần Nhập Excel gần nhất — null khi chưa chọn file/đã huỷ/đã xác nhận xong.
let _wfPositionImportPreview = null;

function renderWfPositionImportPreview() {
  const wrap = document.getElementById('wfPositionImportPreview');
  if (!wrap) return;
  const state = _wfPositionImportPreview;
  if (!state) { wrap.innerHTML = ''; wrap.classList.add('hidden'); return; }
  const errorsHtml = (state.errors || []).length
    ? `<div class="border border-red-200 bg-red-50 rounded p-1.5 max-h-28 overflow-y-auto text-[11px]"><div class="font-bold text-red-700 mb-0.5">⚠️ ${state.errors.length} lỗi — các dòng này sẽ KHÔNG được nhập:</div><ul class="list-disc pl-4 text-red-700">${state.errors.map(e => `<li>${e.row ? `Dòng ${escapeHtml(String(e.row))}: ` : ''}${escapeHtml(e.message)}</li>`).join('')}</ul></div>`
    : '';
  const dupHtml = state.duplicateCount
    ? `<div class="border border-amber-200 bg-amber-50 rounded p-1.5 text-amber-700 text-[11px]">⚠️ ${state.duplicateCount} dòng trùng cặp Chức Danh + Phòng Ban trong file — đã tự loại, chỉ giữ dòng xuất hiện đầu tiên.</div>`
    : '';
  const head = '<th class="p-1">Chức Danh</th><th class="p-1">Phòng Ban</th>';
  const body = state.deduped.map(p => `<tr class="border-t"><td class="p-1">${escapeHtml(p.jobTitle)}</td><td class="p-1">${p.dept ? escapeHtml(p.dept) : '<span class="text-gray-400 italic">(Mọi phòng ban)</span>'}</td></tr>`).join('');
  const tableHtml = state.deduped.length
    ? `<div class="border rounded max-h-40 overflow-auto bg-white"><table class="w-full text-[11px]"><thead><tr class="bg-gray-100 text-left">${head}</tr></thead><tbody>${body}</tbody></table></div>`
    : '';
  const currentCount = (DB.workflowParticipatingPositions || []).length;
  const warnHtml = `<div class="border border-amber-300 bg-amber-50 rounded p-1.5 text-amber-800 font-bold text-[11px]">⚠️ Xác nhận sẽ THAY THẾ TOÀN BỘ danh mục hiện có (${currentCount} mục) bằng ${state.deduped.length} mục đọc được từ file — không phải gộp thêm.</div>`;
  const canConfirm = state.deduped.length > 0;
  wrap.innerHTML = `${errorsHtml}${dupHtml}${tableHtml}${warnHtml}
    <div class="flex gap-2 mt-1.5">
      ${canConfirm ? `<button type="button" data-op="confirmWfPositionImport" class="flex-1 bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">✅ Xác Nhận Thay Thế (${state.deduped.length} vị trí)</button>` : ''}
      <button type="button" data-op="cancelWfPositionImport" class="bg-gray-200 text-gray-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-300">Huỷ</button>
    </div>`;
  wrap.classList.remove('hidden');
}

async function onWfPositionImportFileChange(event) {
  const file = event.target.files[0];
  event.target.value = ''; // cho phép chọn lại đúng file đó lần sau
  const statusEl = document.getElementById('wfPositionImportStatus');
  if (!file) return;
  _wfPositionImportPreview = null;
  renderWfPositionImportPreview();
  if (statusEl) statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  let data;
  try {
    const res = await fetch('/api/admin/object-catalog/workflowParticipatingPositions/parse-import', { method: 'POST', body: formData });
    if (res.status === 401) return handleSessionExpired();
    data = await res.json().catch(() => ({}));
    if (!res.ok) { if (statusEl) statusEl.innerText = `⛔ ${data.error || 'Không đọc được file Excel'}`; return; }
  } catch (e) {
    if (statusEl) statusEl.innerText = `⛔ Không thể kết nối tới máy chủ: ${e.message}`;
    return;
  }
  const items = data.items || [];
  const { deduped, duplicateCount } = dedupeWfPositionPairs(items);
  _wfPositionImportPreview = { fileName: data.fileName || file.name, errors: data.errors || [], totalRows: data.totalRows || 0, deduped, duplicateCount };
  if (statusEl) {
    statusEl.innerText = `📄 "${_wfPositionImportPreview.fileName}": ${deduped.length} vị trí hợp lệ` +
      (duplicateCount ? `, ${duplicateCount} dòng trùng cặp (đã tự loại)` : '') +
      ((data.errors || []).length ? `, ${(data.errors || []).length} lỗi` : '') +
      ' — kiểm tra bảng bên dưới rồi bấm Xác Nhận.';
  }
  renderWfPositionImportPreview();
}

function cancelWfPositionImport() {
  _wfPositionImportPreview = null;
  renderWfPositionImportPreview();
  const statusEl = document.getElementById('wfPositionImportStatus');
  if (statusEl) statusEl.innerText = '';
}

// confirmWfPositionImport() — THAY THẾ TOÀN BỘ DB.workflowParticipatingPositions bằng danh sách đã lọc
// trùng (state.deduped), cùng khuôn snapshot/rollback như saveWorkflowParticipatingPositions() ở trên.
async function confirmWfPositionImport() {
  const state = _wfPositionImportPreview;
  const statusEl = document.getElementById('wfPositionImportStatus');
  if (!state || !state.deduped.length) return;
  const snapshot = (DB.workflowParticipatingPositions || []).map(p => ({ ...p }));
  DB.workflowParticipatingPositions = state.deduped;
  const saved = await syncStorage('workflowParticipatingPositions', { baseline: snapshot, arrayKeyFn: encodeWfPositionPair });
  if (!saved) {
    DB.workflowParticipatingPositions = snapshot;
    if (statusEl) statusEl.innerText = '⛔ Lưu lên máy chủ thất bại, vui lòng thử lại.';
    return;
  }
  logSystemAction('USER_MGM', 'IMPORT_WORKFLOW_POSITIONS', `Nhập Excel danh mục Vị Trí Tham Gia Quy Trình (THAY THẾ TOÀN BỘ): ${state.deduped.length} vị trí`, 'SUCCESS');
  _wfPositionImportPreview = null;
  renderWfPositionImportPreview();
  if (statusEl) statusEl.innerText = `✅ Đã lưu — thay thế toàn bộ danh mục bằng ${state.deduped.length} vị trí.`;
  renderWorkflowParticipatingPositionsWidget(); // đồng bộ lại widget builder (chip + ô thêm) theo dữ liệu mới
}

// ============ Xem trước người THẬT khớp 1 bước "Theo vị trí" (dùng ở màn Quy Trình & Phê Duyệt) ============
// Mirror ĐÚNG điều kiện lib/positionApprovers.js (server): active !== false, canBeApprover||admin, khớp
// ĐÚNG 1 trong các cặp (jobTitle,dept) đã chọn cho bước này — CHỈ để xem trước (UX), server luôn tự
// resolve lại độc lập lúc duyệt/lúc tạo hồ sơ (snapshot), không tin kết quả này.
// 3 TRẠNG THÁI — PHẢI phân biệt rõ, cùng tinh thần resolveKpiEvaluatorsForUser() (lib/orgChart.js,
// "Cấu Hình Đánh Giá KPI Theo Vị Trí"):
//   - 'NOT_CONFIGURED'      : bước CHƯA chọn vị trí nào.
//   - 'CONFIGURED_EMPTY'    : đã chọn >=1 vị trí, nhưng hiện KHÔNG ai (active + canBeApprover) khớp đúng.
//   - 'CONFIGURED_RESOLVED' : tra ra được người thật (users[] không rỗng).
function previewWfPositionApprovers(positionPairs) {
  const pairs = (positionPairs || []).filter(p => p && p.jobTitle);
  if (!pairs.length) return { state: 'NOT_CONFIGURED', users: [] };
  const usernames = resolvePositionApproverUsernamesClient(pairs);
  const users = usernames.map(u => (DB.users || []).find(x => x.username === u)).filter(Boolean);
  return { state: users.length ? 'CONFIGURED_RESOLVED' : 'CONFIGURED_EMPTY', users };
}

function renderWfPositionPreviewHTML(positionPairs) {
  const result = previewWfPositionApprovers(positionPairs);
  if (result.state === 'NOT_CONFIGURED') {
    return '<div class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">⚠️ Chưa chọn vị trí nào cho bước này — chọn ít nhất 1 vị trí ở ô trên.</div>';
  }
  if (result.state === 'CONFIGURED_EMPTY') {
    return '<div class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">⚠️ Đã cấu hình vị trí, nhưng hiện CHƯA có ai vừa giữ đúng vị trí này VỪA có quyền "Người duyệt".</div>';
  }
  return `
    <div class="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">
      ✅ Hiện có ${result.users.length} người sẽ duyệt bước này:
      <ul class="mt-1 space-y-0.5">
        ${result.users.map(u => `<li>👤 ${escapeHtml(u.name)} <span class="text-gray-400">(${escapeHtml(u.username)})</span></li>`).join('')}
      </ul>
    </div>
  `;
}

