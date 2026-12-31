// ==========================================
// DASHBOARD (trang chủ cá nhân hoá) — tách khỏi core.js (Hạ tầng: tách JS client, đợt 6). Gộp 2 khối
// gốc: khối dựng dữ liệu thẻ (buildDashboardCards() + helper đếm/lọc/lưu ẩn-hiện) và khối render
// (renderDashboard()/renderDashboardNews()/modal Cá Nhân Hoá) — vốn nằm cách nhau bởi khối ✅ Phê
// Duyệt xen giữa trong core.js gốc, nay gộp liền vào 1 file cho đúng 1 mối quan tâm. Thuần cơ học,
// không đổi 1 dòng logic — renderDashboard() gọi getMyPendingApprovals()/resolveWfStepsForHub() ở
// core-approvalhub.js và resolveSubmissionWorkflow() ở core.js đều là lời gọi BÊN TRONG thân hàm (chạy
// lúc người dùng đã đăng nhập, sau khi mọi file đã nạp xong) nên không phát sinh phụ thuộc thứ tự nạp.
// ==========================================

// ============================================================
// DASHBOARD (Đợt C) — trang chủ cá nhân hoá: mỗi thẻ dùng lại NGUYÊN điều kiện "canApprove" đã có sẵn
// ở từng module (canApproveStep() + dept-workflow map riêng của module đó, kể cả Hợp đồng từ khi có quy
// trình theo bước) — không có API/permission mới nào, không đổi logic phê duyệt hiện có.
// Cá nhân hoá (ẩn/hiện từng thẻ) lưu ở SERVER (Đợt D — user.dashboardHiddenCards, qua PATCH
// /api/auth/me) để đồng bộ giữa các thiết bị, thay vì chỉ lưu riêng ở từng trình duyệt như Đợt C.
// ============================================================
const DASHBOARD_HIDDEN_LOCAL_KEY = 'vpdt_dashboard_hidden_cards'; // key localStorage cũ (Đợt C) — chỉ còn dùng để di trú 1 lần

function getDashboardHiddenCards() {
  return Array.isArray(currentUser?.dashboardHiddenCards) ? currentUser.dashboardHiddenCards : [];
}

// Ghi lên server rồi cập nhật currentUser tại chỗ (không cần gọi lại /me) — dùng chung cho toggle 1
// thẻ và cho di trú dữ liệu cũ từ localStorage (migrateDashboardHiddenCardsFromLocalStorage()).
async function saveDashboardHiddenCards(arr) {
  try {
    const res = await fetch('/api/auth/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dashboardHiddenCards: arr })
    });
    if (!res.ok) return;
    const updated = await res.json();
    currentUser.dashboardHiddenCards = updated.dashboardHiddenCards || [];
  } catch (e) {
    // Mất mạng lúc lưu tuỳ chỉnh không phải lỗi nghiêm trọng — bỏ qua, lần bấm tuỳ chỉnh sau sẽ thử lại.
  }
}

// Di trú 1 LẦN DUY NHẤT dữ liệu ẩn/hiện thẻ cũ từ localStorage (Đợt C, trước khi có lưu server) lên
// hồ sơ server — chỉ chạy khi server CHƯA có dashboardHiddenCards (tài khoản chưa từng lưu qua Đợt D)
// và trình duyệt này còn giữ lựa chọn cũ, để không làm mất tuỳ chỉnh người dùng đã chọn trước đó.
async function migrateDashboardHiddenCardsFromLocalStorage() {
  if (Array.isArray(currentUser?.dashboardHiddenCards)) return; // đã có trên server, không cần di trú
  let localHidden = [];
  try { localHidden = JSON.parse(localStorage.getItem(DASHBOARD_HIDDEN_LOCAL_KEY) || '[]'); } catch { /* bỏ qua */ }
  if (!Array.isArray(localHidden) || localHidden.length === 0) return;
  await saveDashboardHiddenCards(localHidden);
  localStorage.removeItem(DASHBOARD_HIDDEN_LOCAL_KEY);
  if (!document.getElementById('dashboardSection').classList.contains('hidden')) renderDashboard();
}

// Task không có 1 cờ "approvalStatus" duy nhất — "cần hành động" là hợp của nhiều điều kiện, y hệt
// logic chọn nút chính urgent:true trong renderTasks() (xem candidates.push({..., urgent:true}) ở đó).
function taskNeedsMyAction(t, user) {
  const isAssignee = t.assignedTo === user.username;
  const isCollaborator = (t.collaborators || []).includes(user.username);
  const isAssigner = t.assignedBy === user.username || user.perms?.admin;
  const isOpenTask = t.status !== 'DONE' && t.status !== 'CANCELLED';
  const hasAccepted = (t.collaboratorAccepts || []).some(c => c.username === user.username);
  if (isAssignee && t.status === 'TODO') return true;
  if (isAssigner && t.externalAssignee && t.status === 'TODO') return true;
  if (isCollaborator && !hasAccepted && isOpenTask) return true;
  if (t.pendingExtension && isAssigner) return true;
  if (t.pendingCancellation && isAssigner) return true;
  return false;
}

// Đếm số bản ghi PENDING mà user hiện tại được phép duyệt ở BƯỚC hiện tại — dùng chung cho các module
// có quy trình duyệt theo phòng ban (Tài liệu/Đăng ký xe/Văn phòng/VPP), mirror đúng điều kiện
// "canApprove" đang dùng để hiện nút Duyệt ở từng dòng của renderDocs()/renderCarRegs()/... .
// matchStatuses (tuỳ chọn, mặc định ['PENDING']) — Thanh Toán CẦN override vì thẻ Dashboard cũ (đã vá,
// xem canManagePaymentRequestsClient() bên dưới) còn đếm cả 'NEED_INFO' ("Cần bổ sung"), không chỉ
// 'PENDING' như mọi module khác — mirror matchStatuses của addProcessedItems() (core-approvalhub.js).
function countDeptWorkflowPending(records, wfConfigFor, user, statusField, matchStatuses) {
  const f = statusField || 'status';
  const statuses = matchStatuses || ['PENDING'];
  return (records || []).filter(rec => {
    if (!statuses.includes(rec[f])) return false;
    const wfConfig = wfConfigFor(rec) || {};
    const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, rec.currentStep);
    return canApproveStep(user, currentStepApprovers, rec.history, rec.currentStep);
  }).length;
}

// Registry hành động click cho từng thẻ — dùng key thay vì nhúng thẳng closure vào chuỗi onclick=""
// (không thể stringify closure có biến bắt giữ như subType), build lại mỗi lần renderDashboard().
let dashboardCardActions = {};

// workflowAuditSummaryCache (11/2026, "🔍 Audit Quy Trình") — KHÔNG nằm trong DB.* (route riêng, admin-
// only, xem routes/workflowAudit.js) nên buildDashboardCards() (đồng bộ, đọc thẳng DB.* có sẵn) không
// tính được ngay trong lượt gọi đầu — prefetch 1 lần/phiên (cờ InFlight chặn gọi trùng khi renderDashboard()
// chạy dồn dập), rồi tự renderDashboard() lại đúng 1 lần khi có dữ liệu — cùng khuôn prefetch
// _hrLinkedUsernamesCache ở module-admin-userstaging.js.
let _workflowAuditSummaryCache = null;
let _workflowAuditSummaryFetchInFlight = false;
// userAuditSummaryCache/systemAuditSummaryCache (11/2026, "🔍 Audit Người Dùng"/"🔍 Audit Hệ Thống") —
// CÙNG khuôn prefetch _workflowAuditSummaryCache ở trên, route riêng /api/admin/user-audit//system-audit.
let _userAuditSummaryCache = null;
let _userAuditSummaryFetchInFlight = false;
let _systemAuditSummaryCache = null;
let _systemAuditSummaryFetchInFlight = false;
// hrProfileAuditSummaryCache (11/2026, "🔍 Audit Nhân Sự") — CÙNG khuôn prefetch 3 cache ngay trên,
// nhưng route /api/hr/profile-audit KHÔNG chặn theo admin — gate theo canAccessHrAuditModule() (core.js).
let _hrProfileAuditSummaryCache = null;
let _hrProfileAuditSummaryFetchInFlight = false;

// Đặt sẵn bộ lọc Trạng Thái = "Đang Chờ Duyệt" của module rồi kích hoạt lại render — dùng cho các thẻ
// Dashboard mà module đích ĐÃ CÓ SẴN ô lọc trạng thái (không phải mọi module đều có, xem ghi chú từng
// addCard bên dưới) để bấm vào thẳng đúng danh sách cần xử lý, không phải tự lọc tay thêm 1 bước.
function applyPendingStatusFilter(selectId, onChangeFn) {
  const el = document.getElementById(selectId);
  if (el) { el.value = 'PENDING'; onChangeFn(); }
}

function buildDashboardCards(user) {
  dashboardCardActions = {};
  const cards = [];
  function addCard(cfg) { dashboardCardActions[cfg.key] = cfg.action; cards.push(cfg); }

  // Ha tang: nap module theo cum, dot 7 - switchTab() gio la HAM BAT DONG BO (co the phai nap 1 cum
  // module-*.js chua tung mo trong phien) - MOI action() ben duoi PHAI await switchTab() truoc khi goi
  // setXSubTab()/applyPendingStatusFilter() ngay sau (ca 2 co the dinh nghia trong CHINH cum vua nap).

  const docCount = countDeptWorkflowPending(DB.docs, doc => resolveDocWorkflowConfigForItemClient(doc), user);
  addCard({ key: 'doc', icon: '📂', label: 'Tài liệu chờ duyệt', count: docCount, show: docCount > 0,
    action: async () => { await switchTab('doc'); applyPendingStatusFilter('filterStatus', onFilterChange); } });

  const subCount = countDeptWorkflowPending(DB.submissions, sub => resolveSubmissionWorkflow(sub), user);
  addCard({ key: 'submission', icon: '📜', label: 'Văn bản trình chờ duyệt', count: subCount, show: subCount > 0,
    action: async () => { await switchTab('submission'); applyPendingStatusFilter('filterStatusSub', onSubFilterChange); } });

  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Cao — cùng loại lỗi vừa vá ở thẻ Thanh Toán): trước đây
  // loại bỏ HẲN phụ lục (`.filter(c => !c.isAddendum)`) khỏi đếm, dù phụ lục đi qua ĐÚNG quy trình phê
  // duyệt theo bước y hệt hợp đồng gốc (cùng approvalStatus/effectiveSteps/effectiveApprovers, xem
  // buildEffectiveContractApprovalWorkflowServer() — lib/createValidation.js) — approver hợp lệ của MỘT
  // PHỤ LỤC đang chờ duyệt không bao giờ thấy thẻ này sáng lên trên Dashboard dù hồ sơ thật sự cần họ xử
  // lý. Bỏ hẳn bộ lọc loại trừ, đếm CẢ hợp đồng gốc lẫn phụ lục (khớp đúng cách module Hợp Đồng tự tính
  // thẻ nội bộ của nó — pendingRoots + pendingAddenda — ở module-hopdong.js).
  const contractCount = countDeptWorkflowPending(DB.contracts, c => resolveContractApprovalWorkflow(c), user, 'approvalStatus');
  addCard({ key: 'contract', icon: '📄', label: 'Hợp đồng chờ duyệt', count: contractCount, show: contractCount > 0,
    action: async () => { await switchTab('contract'); setContractSubTab('APPROVAL'); } });

  const meetingCanApprove = canApproveMeeting(user);
  const meetingCount = meetingCanApprove ? (DB.meetings || []).filter(m => m.status === 'PENDING').length : 0;
  addCard({ key: 'meeting', icon: '📅', label: 'Đặt phòng họp chờ duyệt', count: meetingCount, show: meetingCanApprove,
    action: async () => { await switchTab('meeting'); applyPendingStatusFilter('filterStatusMeeting', onMeetingFilterChange); } });

  const carCount = countDeptWorkflowPending(DB.carRegs, c => resolveCarWorkflowConfigForItemClient(c), user);
  addCard({ key: 'car', icon: '🚗', label: 'Đăng ký xe chờ duyệt', count: carCount, show: carCount > 0,
    action: async () => { await switchTab('car'); applyPendingStatusFilter('filterStatusCar', onCarFilterChange); } });

  [
    { key: 'officeBuy', subType: 'MUA_BAN', icon: '🛒', label: 'Mua Bán chờ duyệt' },
    { key: 'officeFix', subType: 'SUA_CHUA', icon: '🔧', label: 'Sửa Chữa chờ duyệt' }
  ].forEach(({ key, subType, icon, label }) => {
    const subTypeReqs = (DB.officeReqs || []).filter(o => o.subType === subType);
    const count = countDeptWorkflowPending(subTypeReqs, o => resolveOfficeWorkflowConfigForItemClient(o), user);
    addCard({ key, icon, label, count, show: count > 0,
      action: async () => { await switchTab('office'); setOfficeSubTab(subType); applyPendingStatusFilter('filterStatusOffice', onOfficeFilterChange); } });
  });

  // LỖI ĐÃ VÁ (rà soát chuyên sâu 4-agent song song, 9/2026): trước đây thẻ này dùng
  // canManagePaymentRequestsClient() (chỉ admin/paymentManage) làm gate + đếm PHẲNG mọi đề nghị PENDING/
  // NEED_INFO — khác hẳn 4 thẻ module khác ngay trên (docCount/subCount/carCount/officeBuy/officeFix đều
  // dùng countDeptWorkflowPending(), tính đúng theo BƯỚC hiện tại + approver thật, kể cả approver theo
  // dept-workflow hoặc "Nhóm Phê Duyệt Cuối" PAYMENT không có paymentManage) — approver hợp lệ không có
  // paymentManage không bao giờ thấy thẻ nhắc dù có hồ sơ cần họ xử lý thật sự. Đồng bộ dùng
  // countDeptWorkflowPending() như mọi thẻ khác, giữ nguyên matchStatuses ['PENDING','NEED_INFO'] của
  // hành vi cũ.
  const paymentCount = countDeptWorkflowPending(DB.paymentRequests, pr => resolvePaymentApprovalWorkflow(pr), user, 'status', ['PENDING', 'NEED_INFO']);
  addCard({ key: 'payment', icon: '💰', label: 'Thanh toán chờ duyệt', count: paymentCount, show: paymentCount > 0,
    action: async () => { await switchTab('office'); setOfficeSubTab('PAYMENT'); } });

  const vppCount = countDeptWorkflowPending(DB.vppRegistrations, r => resolveVppWorkflowConfigForItemClient(r), user);
  addCard({ key: 'vpp', icon: '🖇️', label: 'Văn phòng phẩm chờ duyệt', count: vppCount, show: vppCount > 0,
    action: async () => { await switchTab('vpp'); setVppSubTab('REGISTER'); } });

  const reportAggCan = canAggregateReportsClient(user);
  const reportAggCount = reportAggCan ? (DB.reportEntries || []).filter(e => e.status === 'SUBMITTED').length : 0;
  addCard({ key: 'periodicReport', icon: '📅', label: 'Báo cáo định kỳ chờ tổng hợp', count: reportAggCount, show: reportAggCan,
    action: async () => { await switchTab('periodicReport'); setPeriodicReportSubTab('AGGREGATE'); } });

  const shareCanApprove = canApproveInternalPost(user);
  const shareCount = shareCanApprove ? (DB.internalPosts || []).filter(p => p.type === 'SHARE' && p.status === 'PENDING').length : 0;
  addCard({ key: 'internalShare', icon: '💬', label: 'Góc chia sẻ chờ duyệt', count: shareCount, show: shareCanApprove,
    action: async () => { await switchTab('internal'); setInternalSubTab('SHARE'); } });

  const taskCount = (DB.tasks || []).filter(t => taskNeedsMyAction(t, user)).length;
  addCard({ key: 'task', icon: '📋', label: 'Công việc cần xử lý', count: taskCount, show: true,
    action: () => switchTab('task') });

  // Chuyển Tiếp Xin Ý Kiến (forwardThreads[], Văn Bản Trình/Hợp Đồng) — đếm ĐÚNG số cạnh CHƯA phản hồi
  // mà currentUser là forwardedTo (xem collectForwardInboxEntries() — quét cả 2 module), không cần quyền
  // gì đặc biệt (ai cũng có thể được chuyển tiếp nhờ ý kiến, kể cả không có quyền duyệt module đó).
  const forwardInboxCount = collectForwardInboxEntries().filter(e => !e.node.reply).length;
  addCard({ key: 'forwardInbox', icon: '📨', label: 'Được nhờ cho ý kiến', count: forwardInboxCount, show: forwardInboxCount > 0,
    action: () => openForwardInboxModal() });

  // "🔍 Audit Quy Trình: Lỗ Hổng Phê Duyệt" (11/2026) — CHỈ admin (route /api/admin/workflow-audit/summary
  // tự chặn 403 non-admin, không gọi phí công nếu chắc chắn bị từ chối). Đếm lấy từ cache quét gần nhất
  // (job hằng ngày + lần "🔄 Quét Ngay" gần nhất) — xem renderWorkflowAuditPanel()/module-workflow.js.
  if (user?.perms?.admin) {
    if (_workflowAuditSummaryCache === null && !_workflowAuditSummaryFetchInFlight) {
      _workflowAuditSummaryFetchInFlight = true;
      fetch('/api/admin/workflow-audit/summary')
        .then(r => (r.ok ? r.json() : null))
        .then(data => { _workflowAuditSummaryCache = data || { total: 0 }; })
        .catch(() => { _workflowAuditSummaryCache = { total: 0 }; })
        .finally(() => { _workflowAuditSummaryFetchInFlight = false; renderDashboard(); });
    }
    const auditTotal = _workflowAuditSummaryCache?.total || 0;
    // Điểm đến đã đổi (11/2026, dời "🔍 Audit Quy Trình" từ tab WORKFLOW sang tab ADMIN "cho đồng bộ"
    // với 2 audit mới Người Dùng/Hệ Thống) — route/cache tóm tắt vẫn y hệt, chỉ đổi setSystemSubTab/
    // setAdminSubTab đích.
    addCard({ key: 'workflowAudit', icon: '⚠️', label: 'Quy trình có lỗ hổng duyệt', count: auditTotal, show: auditTotal > 0,
      action: async () => { await switchTab('system'); setSystemSubTab('ADMIN'); setAdminSubTab('AUDITWORKFLOW'); } });

    // "🔍 Audit Người Dùng"/"🔍 Audit Hệ Thống" (11/2026) — CÙNG khuôn thẻ Audit Quy Trình ngay trên,
    // chỉ khác điểm đến (setAdminSubTab() bên trong tab ADMIN, không phải setSystemSubTab('WORKFLOW')).
    if (_userAuditSummaryCache === null && !_userAuditSummaryFetchInFlight) {
      _userAuditSummaryFetchInFlight = true;
      fetch('/api/admin/user-audit/summary')
        .then(r => (r.ok ? r.json() : null))
        .then(data => { _userAuditSummaryCache = data || { total: 0 }; })
        .catch(() => { _userAuditSummaryCache = { total: 0 }; })
        .finally(() => { _userAuditSummaryFetchInFlight = false; renderDashboard(); });
    }
    const userAuditTotal = _userAuditSummaryCache?.total || 0;
    addCard({ key: 'userAudit', icon: '👤', label: 'Audit Người Dùng có phát hiện', count: userAuditTotal, show: userAuditTotal > 0,
      action: async () => { await switchTab('system'); setSystemSubTab('ADMIN'); setAdminSubTab('AUDITUSER'); } });

    if (_systemAuditSummaryCache === null && !_systemAuditSummaryFetchInFlight) {
      _systemAuditSummaryFetchInFlight = true;
      fetch('/api/admin/system-audit/summary')
        .then(r => (r.ok ? r.json() : null))
        .then(data => { _systemAuditSummaryCache = data || { total: 0 }; })
        .catch(() => { _systemAuditSummaryCache = { total: 0 }; })
        .finally(() => { _systemAuditSummaryFetchInFlight = false; renderDashboard(); });
    }
    const systemAuditTotal = _systemAuditSummaryCache?.total || 0;
    addCard({ key: 'systemAudit', icon: '🖥️', label: 'Audit Hệ Thống có phát hiện', count: systemAuditTotal, show: systemAuditTotal > 0,
      action: async () => { await switchTab('system'); setSystemSubTab('ADMIN'); setAdminSubTab('AUDITSYSTEM'); } });
  }

  // "🔍 Audit Nhân Sự" (11/2026) — KHÁC 3 thẻ Audit trên (admin-only): gate theo canAccessHrAuditModule()
  // — mở cho người có quyền quản lý/xem Hồ Sơ/Hợp Đồng/Báo Cáo HR, không bắt buộc admin.
  if (canAccessHrAuditModule(user)) {
    if (_hrProfileAuditSummaryCache === null && !_hrProfileAuditSummaryFetchInFlight) {
      _hrProfileAuditSummaryFetchInFlight = true;
      fetch('/api/hr/profile-audit/summary')
        .then(r => (r.ok ? r.json() : null))
        .then(data => { _hrProfileAuditSummaryCache = data || { total: 0 }; })
        .catch(() => { _hrProfileAuditSummaryCache = { total: 0 }; })
        .finally(() => { _hrProfileAuditSummaryFetchInFlight = false; renderDashboard(); });
    }
    const hrProfileAuditTotal = _hrProfileAuditSummaryCache?.total || 0;
    addCard({ key: 'hrProfileAudit', icon: '🔍', label: 'Audit Nhân Sự có phát hiện', count: hrProfileAuditTotal, show: hrProfileAuditTotal > 0,
      action: () => switchTab('hrAudit') });
  }

  return cards;
}

function handleDashboardCardClick(key) {
  const fn = dashboardCardActions[key];
  if (fn) Promise.resolve(fn()).catch(err => console.error('handleDashboardCardClick:', key, err));
}

function renderDashboard() {
  document.getElementById('dashboardGreeting').innerText = `Xin chào, ${currentUser.name}!`;

  const hidden = getDashboardHiddenCards();
  const allCards = buildDashboardCards(currentUser);
  const relevantCards = allCards.filter(c => c.show);
  const visibleCards = relevantCards.filter(c => !hidden.includes(c.key));

  const grid = document.getElementById('dashboardStatsGrid');
  document.getElementById('dashboardEmptyNote').classList.toggle('hidden', visibleCards.length > 0);
  // Giai đoạn 2d "HCRC Workspace Refresh" (11/2026, kế hoạch đã duyệt): đổi sang .stat-card dùng chung
  // (app.css, Giai đoạn 1) — icon trong khung bo góc + shadow nhẹ thay cho khối chữ phẳng cũ (dải màu
  // trái border-l-4). count > 0 ("cần chú ý ngay") dùng màu warning, count = 0 dùng neutral (nhạt đi,
  // dồn mắt vào thẻ thật sự cần xử lý) — xem .stat-card-icon.warning/.neutral, .stat-card-num.warning/
  // .neutral ngay dưới .stat-card gốc.
  grid.innerHTML = visibleCards.map(c => {
    const tone = c.count > 0 ? 'warning' : 'neutral';
    return `
    <div data-op="handleDashboardCardClick" data-arg0="${c.key}" class="stat-card dash-card cursor-pointer transition-all hover:scale-[1.02]">
      <div class="stat-card-icon ${tone}">${c.icon}</div>
      <div class="stat-card-num ${tone}">${c.count}</div>
      <div class="stat-card-label">${escapeHtml(c.label)}</div>
    </div>`;
  }).join('');

  renderDashboardShortcuts();
  renderDashboardNews();
}

function renderDashboardNews() {
  const section = document.getElementById('dashboardNewsSection');
  if (!canAccessInternalModule(currentUser)) { section.classList.add('hidden'); return; }

  const typeLabel = { NEWS: '📰 Nhịp Sống HCRC', TRAINING: '🎓 Đào tạo', REWARD: '🏆 Khen thưởng' };
  const now = Date.now();
  // Trang chủ CHỈ hiện bài THẬT SỰ đã công khai (APPROVED, không còn "Chờ đăng") — DB.internalPosts của
  // chính tác giả/người duyệt còn có thể chứa cả bài Nháp/Yêu cầu bổ sung/Đã ẩn/Chờ đăng của riêng họ
  // (server chỉ trả về bài họ được xem, xem canViewInternalPost() ở lib/recordViewScope.js), không được
  // để những bài đó lọt vào khung "tin mới nhất" trang chủ như thể đã đăng công khai cho mọi người.
  const visiblePosts = (DB.internalPosts || []).filter(p =>
    p.type !== 'SHARE' && (!p.status || p.status === 'APPROVED') && !isInternalPostScheduled(p));

  // Ưu tiên bài đang GHIM (còn hạn) lên đầu — sắp theo hạn ghim còn XA NHẤT trước (Đợt E). Bài thường
  // (không ghim/đã hết hạn ghim) xếp sau, mới nhất trước — sắp theo id (Date.now() lúc tạo, xem
  // lib/createValidation.js) thay vì parse chuỗi createdAt (đã format vi-VN, không parse ngược lại
  // đáng tin cậy được). Giữ 2 nhóm tách biệt (không trộn) để bài ghim luôn nổi bật lên đầu.
  const isActivePinned = p => p.pinned && p.pinExpiresAt && new Date(p.pinExpiresAt).getTime() > now;
  const pinnedPosts = visiblePosts.filter(isActivePinned).sort((a, b) => new Date(b.pinExpiresAt) - new Date(a.pinExpiresAt));
  const otherPosts = visiblePosts.filter(p => !isActivePinned(p)).sort((a, b) => b.id - a.id);
  // "Tin ưu tiên" (tuyển dụng) hiện mặc định ở đây (11/2026, yêu cầu người dùng: "các tin ưu tiên sẽ
  // được mặc định hiển thị ở trang chủ trong phần tin tức nổi bật khi người dùng đăng nhập vào là sẽ
  // thấy") — trước đây CHỈ nổi lên đầu danh sách NGAY TRONG tab Tuyển Dụng (isRecruitmentJobPriority(),
  // module-internalcomms-nhipsong.js — "pinned && status OPEN"), KHÔNG lộ ra Trang Chủ. Mirror NGUYÊN
  // VĂN điều kiện đó tại đây (không gọi hàm của module-internalcomms-nhipsong.js vì đó là cụm script tải
  // lười RIÊNG, có thể CHƯA được nạp lúc Dashboard render). Cùng gate module "internal" như internalPosts
  // ở trên (canAccessInternalModule() đã chặn sớm đầu hàm) nên không lộ thêm dữ liệu ngoài phạm vi đã cho
  // xem.
  // SỬA GHI CHÚ SAI (11/2026, cùng đợt vá lỗi "F5 mới hiện tin ưu tiên"): dòng cũ ở đây từng khẳng định
  // "DB.recruitmentJobs thì luôn có sẵn, tải cùng initDatabase() không phụ thuộc module JS nào" — SAI,
  // đây chính là nguyên nhân gốc của lỗi. DB.recruitmentJobs thuộc nhóm DỮ LIỆU lazy 'internalHub' (khác
  // với "cụm SCRIPT lazy" nhắc ở trên — 2 khái niệm riêng, xem LAZY_DATA_GROUPS ở routes/data.js), chỉ
  // tải XONG THỰC SỰ sau khi prefetchLazyTabResources() (core.js, chạy NỀN sau khi Dashboard đã render
  // lần đầu) gọi loadDataGroup('internalHub') trả về — lúc Dashboard render lần đầu ngay sau đăng nhập,
  // mảng này vẫn RỖNG. Vá tại loadDataGroup() (core.js): tự gọi lại renderDashboardNews() khi nhóm
  // 'internalHub' tải xong, NẾU Trang chủ đang hiển thị — xem chú thích đầy đủ ở đó.
  // Xếp TRƯỚC CẢ bài ghim Nhịp Sống (ưu tiên tuyển dụng là tín hiệu "cần tuyển gấp", đẩy MỚI NHẤT trước).
  const priorityJobs = (DB.recruitmentJobs || [])
    .filter(j => j && j.pinned && j.status === 'OPEN')
    .sort((a, b) => (new Date(b.pinnedAt).getTime() || 0) - (new Date(a.pinnedAt).getTime() || 0))
    .map(j => Object.assign({ __kind: 'recruitmentJob' }, j));
  const posts = [...priorityJobs, ...pinnedPosts, ...otherPosts].slice(0, 6);

  section.classList.remove('hidden');
  const container = document.getElementById('dashboardNewsContainer');
  if (posts.length === 0) {
    container.innerHTML = `<div class="md:col-span-2 text-center p-6 text-gray-500 italic bg-white rounded border">Chưa có tin tức nào.</div>`;
    return;
  }
  // Mỗi box (9/2026): thumbnail bên trái (getInternalPostCoverImage() ở core.js — ưu tiên
  // coverImage/images[0] của bài mới, lùi về attachment ảnh của bài cũ; không có ảnh thì hiện ô
  // placeholder xám cùng kích thước để không lệch layout), nút "Xem thêm →" cố định góc dưới-phải NẰM
  // BÊN TRONG cùng khối data-op-seq (click box hay click nút đều nổi bọt tới cùng 1 closest('[data-op-seq]')
  // -> cùng hành vi mở chi tiết, không cần handler riêng), hover đổi nền/viền theo tông fuchsia của
  // Truyền Thông Nội Bộ (cùng màu nhãn loại tin + nút tab con đang chọn ở module này).
  //
  // LỊCH SỬ: đợt 11/2026 trước đó từng tăng thumbnail "gấp 6" lên 1 cỡ CỐ ĐỊNH 336px
  // (w-[336px]/h-[336px]), KHÔNG phân biệt breakpoint — gây 2 lỗi người dùng báo lại ngay sau đó: (1)
  // ảnh quá to trên desktop (cả khung tin chiếm gần hết màn hình), (2) NGHIÊM TRỌNG hơn trên điện thoại
  // hẹp: thumbnail 336px với flex-shrink-0 chiếm gần hết chiều ngang card, đẩy cột chữ bên cạnh (dù đã
  // có min-w-0 flex-1) co lại gần như BẰNG 0 hoặc ÂM -> chữ bị bẻ dọc từng ký tự 1 dòng (ảnh chụp thật
  // người dùng gửi xác nhận lỗi này). VÁ LẠI: thumbnail co giãn thật theo breakpoint (w-16/h-16 = 64px
  // điện thoại nhỏ -> sm:w-20/h-20 = 80px -> md:w-24/h-24 = 96px desktop) — luôn đủ nhỏ để cột chữ có
  // chỗ, luôn đủ lớn để dễ nhận diện ảnh. Emoji placeholder đổi theo (text-6xl -> text-2xl/text-3xl) cho
  // khớp cỡ ô mới, không còn "lọt thỏm" lẫn không còn tràn ra ngoài ô nhỏ hơn.
  //
  // Khung tin (11/2026, "gọn giống Facebook") — #dashboardNewsSection đổi từ lưới 2 cột
  // (md:grid-cols-2) sang 1 cột DUY NHẤT, bọc max-w-2xl mx-auto (index.html) — khớp bố cục feed Facebook
  // thật (1 bài/dòng, cột giữa hẹp lại thay vì chiếm hết chiều ngang màn hình desktop).
  //
  // "Sapo" (11/2026, theo yêu cầu người dùng "mỗi trang tin hiện vài dòng sapo") — thêm đoạn trích ngắn
  // nội dung bài (internalPostPlainText(), module-internalcomms-nhipsong.js — cùng hàm đã dùng làm
  // snippet feed Nhịp Sống HCRC), cắt bớt + line-clamp-2 (giới hạn tối đa 2 dòng hiển thị, phần dư tự ẩn
  // kèm "…" CSS, không cần tự cắt chữ cho khớp 100% — tránh lệch dòng nếu font-size người dùng tuỳ chỉnh
  // khác máy test). Không hiện gì nếu bài không có nội dung (ảnh/video thuần).
  // Các class mới (sm:w-20/sm:h-20/md:w-24/md:h-24) cần `npm run build:css` lại — xem tailwind.config.js.
  // LỖI ĐÃ VÁ (11/2026, người dùng báo "user login lần đầu không thấy Tin Tức Nổi Bật" — cả
  // mobile/desktop): CÙNG LỚP LỖI đã vá ở renderInternalNewsCard()/renderInternalFeedStyle()
  // (module-internalcomms-nhipsong.js, xem chú thích đầy đủ ở đó) nhưng CHƯA được áp dụng ở đây —
  // .map() KHÔNG có try/catch nghĩa là 1 bài BẤT KỲ lỗi dữ liệu (field thiếu/sai) làm exception ném ra
  // GIỮA CHỪNG, huỷ NGUYÊN lượt gán container.innerHTML. Với user ĐÃ dùng app trước đó, container còn
  // giữ nội dung CŨ từ lượt render thành công gần nhất nên nhìn qua vẫn "có vẻ ổn" (dù là Tin Tức cũ) —
  // nhưng với user login LẦN ĐẦU (chưa có lượt render nào trước đó), container trống trơn ngay từ đầu,
  // nên kết quả là phần "📣 Tin Tức Nổi Bật" hiện tiêu đề xong KHÔNG có gì bên dưới (không cả thông báo
  // "Chưa có tin tức nào.") — trông như tính năng biến mất hẳn. Bọc riêng từng bài: 1 bài lỗi chỉ mất
  // đúng bài đó, KHÔNG còn làm hỏng/để trống nguyên khung tin.
  container.innerHTML = posts.map(p => {
    try {
      // Tin tuyển dụng ưu tiên dùng khung riêng (field khác hẳn internalPosts: bannerUrl/title/hiringDept,
      // không có author/nội dung bài viết) — click điều hướng sang tab "Tuyển Dụng" (không có modal chi
      // tiết riêng như internalPosts) qua openRecruitmentJobFromDashboard() (module-internalcomms-nhipsong.js).
      if (p.__kind === 'recruitmentJob') {
        const thumbSizeClasses = 'w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24';
        const thumbHTML = p.bannerUrl
          ? `<img src="${escapeHtml(p.bannerUrl)}" alt="${escapeHtml(p.title || '')}" loading="lazy" class="dash-news-thumb ${thumbSizeClasses} rounded object-cover border border-gray-200 bg-gray-50 flex-shrink-0">`
          : `<div class="dash-news-thumb dash-news-thumb-placeholder ${thumbSizeClasses} rounded border border-gray-200 bg-gray-100 text-gray-400 text-2xl sm:text-3xl flex items-center justify-center flex-shrink-0" aria-hidden="true">💼</div>`;
        const addressText = [p.location, p.hiringDept].filter(Boolean).join(' — ');
        return `
      <div data-op="openRecruitmentJobFromDashboard" data-arg0="${Number(p.id)}" class="dash-news-card group relative flex gap-3 bg-white rounded border border-amber-300 ring-1 ring-amber-200 p-3 pb-7 cursor-pointer transition-colors hover:shadow hover:bg-amber-50">
        ${thumbHTML}
        <div class="min-w-0 flex-1">
          <div class="text-[10px] font-bold text-red-700">🔥 Tin ưu tiên — Tuyển dụng</div>
          <div class="font-bold text-gray-800 text-sm break-words">${escapeHtml(p.title)}</div>
          <div class="text-xs text-gray-500 mt-0.5">${escapeHtml(addressText || 'Chưa rõ địa chỉ')}</div>
        </div>
        <span class="dash-news-more absolute bottom-1.5 right-3 text-xs font-semibold text-amber-700 group-hover:underline">Xem thêm →</span>
      </div>`;
      }
      const cover = getInternalPostCoverImage(p);
      const thumbSizeClasses = 'w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24';
      const thumbHTML = cover
        ? `<img src="${escapeHtml(cover.fileUrl)}" alt="${escapeHtml(cover.fileName || p.title || '')}" loading="lazy" class="dash-news-thumb ${thumbSizeClasses} rounded object-cover border border-gray-200 bg-gray-50 flex-shrink-0">`
        : `<div class="dash-news-thumb dash-news-thumb-placeholder ${thumbSizeClasses} rounded border border-gray-200 bg-gray-100 text-gray-400 text-2xl sm:text-3xl flex items-center justify-center flex-shrink-0" aria-hidden="true">🖼️</div>`;
      const snippet = internalPostPlainText(p).slice(0, 220);
      const snippetHTML = snippet ? `<p class="text-xs text-gray-600 mt-1 line-clamp-2">${escapeHtml(snippet)}</p>` : '';
      return `
      <div data-op="viewInternalPostDetail" data-arg0="${Number(p.id)}" class="dash-news-card group relative flex gap-3 bg-white rounded border border-gray-200 p-3 pb-7 cursor-pointer transition-colors hover:shadow hover:bg-fuchsia-50 hover:border-fuchsia-300">
        ${thumbHTML}
        <div class="min-w-0 flex-1">
          <div class="text-[10px] font-bold text-fuchsia-700">${escapeHtml(typeLabel[p.type] || p.type)}${isActivePinned(p) ? ' <span class="text-amber-600">📌 Đã ghim</span>' : ''}</div>
          <div class="font-bold text-gray-800 text-sm break-words">${escapeHtml(p.title)}</div>
          <div class="text-xs text-gray-500 mt-0.5">${escapeHtml(p.authorName)} — ${escapeHtml(p.createdAt)}</div>
          ${snippetHTML}
        </div>
        <span class="dash-news-more absolute bottom-1.5 right-3 text-xs font-semibold text-fuchsia-700 group-hover:underline">Xem thêm →</span>
      </div>`;
    } catch (e) {
      console.error('Lỗi hiển thị 1 tin ở Dashboard (bỏ qua, không làm trống cả khung Tin Tức Nổi Bật):', p?.id, e);
      return '';
    }
  }).join('');
}

function openDashboardCustomizeModal() {
  const hidden = dashboardHiddenWorking = [...getDashboardHiddenCards()];
  const relevantCards = buildDashboardCards(currentUser).filter(c => c.show);
  const list = document.getElementById('dashboardCustomizeList');
  if (relevantCards.length === 0) {
    list.innerHTML = `<p class="text-sm text-gray-500 italic">Hiện chưa có thẻ nào liên quan tới bạn.</p>`;
  } else {
    list.innerHTML = relevantCards.map(c => `
      <label class="flex items-center gap-2 text-sm p-1.5 rounded hover:bg-gray-50 cursor-pointer">
        <input type="checkbox" data-op-change="onDashboardCustomizeToggleFromCheckbox" data-arg0="${c.key}" data-arg-el="1" ${hidden.includes(c.key) ? '' : 'checked'}>
        <span>${c.icon} ${escapeHtml(c.label)}</span>
      </label>
    `).join('');
  }
  startShortcutEdit();
  document.getElementById('dashboardCustomizeModal').classList.remove('hidden');
  document.getElementById('dashCustomBox').focus();
}

async function closeDashboardCustomizeModal() {
  if (!(await saveShortcutEdit())) return;
  document.getElementById('dashboardCustomizeModal').classList.add('hidden');
  renderDashboard();
  document.querySelector('#dashboardSection [data-op="openDashboardCustomizeModal"]')?.focus();
}

// Mảng key đang thao tác dở trong modal — mutate trực tiếp thay vì đọc lại currentUser.
// dashboardHiddenCards mỗi lần tick (đọc lại dễ bị "mất" lượt tick nhanh liên tiếp trước khi PATCH
// trước đó kịp phản hồi cập nhật currentUser). Khởi tạo lại mỗi lần mở modal.
let dashboardHiddenWorking = [];

function onDashboardCustomizeToggle(key, checked) {
  dashboardHiddenWorking = checked ? dashboardHiddenWorking.filter(k => k !== key) : [...new Set([...dashboardHiddenWorking, key])];
  saveDashboardHiddenCards(dashboardHiddenWorking);
}
// Wrapper cho CSP data-op-change (đợt D): checkbox trong #dashboardCustomizeList cần .checked của
// chính nó (this.checked) chứ không phải 1 tham số literal — dùng data-arg-el="1" để nhận cả phần tử
// checkbox rồi tự đọc .checked ở đây, khớp cách các wrapper "FromCheckbox" khác trong hệ thống.
function onDashboardCustomizeToggleFromCheckbox(key, checkboxEl) {
  onDashboardCustomizeToggle(key, checkboxEl.checked);
}

// ============================================================
// TRUY CẬP NHANH (v33.76) — mỗi người tự chọn chức năng hay dùng để mở từ trang chủ.
// Danh sách chức năng lấy từ chính menu trái: mục nào menu đang ẩn vì thiếu quyền thì ở đây cũng không có, không phải khai quyền thêm.
// Máy chủ chỉ lưu khoá (user.dashboardShortcuts); lệnh mở luôn lấy từ menu hoặc QUICK_TASKS, không chạy chuỗi đã lưu.
// ============================================================
const SHORTCUT_MAX = 12, SHORTCUT_SUGGEST = 4;
const QUICK_TASKS = [
  { key: 'task:leave', icon: '🏖️', label: 'Xin nghỉ phép, nghỉ bù', can: (u) => canAccessHrAttendanceModule(u) && hasModuleAccess(u, 'hrAttendanceSelf'), run: async () => { if (await openHacSelfPane('LEAVE')) return openHacLeaveRequestModal(); } },
  { key: 'task:explain', icon: '🕘', label: 'Giải trình công', can: (u) => canAccessHrAttendanceModule(u) && hasModuleAccess(u, 'hrAttendanceSelf'), run: () => openHacSelfPane('BOARD') },
  { key: 'task:overtime', icon: '⏰', label: 'Đăng ký làm thêm', can: (u) => canAccessHrAttendanceModule(u) && hasModuleAccess(u, 'hrAttendanceSelf'), run: () => openHacSelfPane('OVERTIME') },
  { key: 'task:kpi', icon: '🎯', label: 'Tự đánh giá KPI', can: (u) => canAccessKpiReviewModule(u), run: openMyKpi },
  { key: 'task:training', icon: '🎓', label: 'Lớp học của tôi', can: (u) => canAccessInternalModule(u) && canAccessInternalSubTab(u, 'TRAINING') && canAccessTrainingLmsTab(u, 'MY_REGS'), run: async () => { await switchTab('internal'); await setInternalSubTab('TRAINING'); await ensureFnReady('setTrainingLmsTab'); return setTrainingLmsTab('MY_REGS'); } }
];
// Trả true khi tài khoản có hồ sơ nhân sự và đã vào đúng tab; chưa liên kết hồ sơ thì màn Công & Phép tự báo.
async function openHacSelfPane(pane) {
  await switchTab('hrAttendance'); await ensureFnReady('setHrAttendanceView');
  setHrAttendanceView('SELF'); if (!DB.myEmployeeCode) return false;
  setPane('hrSelf', pane); return true;
}
async function openMyKpi() {
  await switchTab('kpiReview'); if (typeof kpr === 'undefined' || !kpr) return; if (kpr.group === 'me') return setKprPane('plan');
  if (!kprLeave()) return; kpr.dirty = false; kpr.pane.me = 'plan'; return setKprGroup('me');
}
const shortcutText = (el) => (el?.textContent || '').replace(/\s+/g, ' ').replace(/\s*\(\d+\+?\)\s*$/, '').trim(); // bỏ số việc chờ ở cuối nhãn
// Mọi chức năng người này đang mở được: [{ key, group, icon, label, run }].
function buildShortcutCatalog() {
  const items = [], names = new Map();
  document.querySelectorAll('nav .sidebar-item[data-op="switchTab"], nav .sidebar-subitem[data-op-seq]').forEach((el) => {
    const wrap = el.closest('[id$="NavWrap"]'), seq = el.dataset.opSeq ? el.dataset.opSeq.split('|').filter(p => !/^close\w+Dropdown\(\)$/.test(p)).join('|') : `switchTab(${el.dataset.arg0})`;
    if (seq === 'switchTab(dashboard)') return;
    const group = wrap ? shortcutText(wrap.querySelector('.sidebar-item .sidebar-label')) : 'Chung', all = shortcutText(el), at = all.search(/\p{L}/u);
    const icon = all.slice(0, at).trim(), label = all.slice(at), name = label.toLowerCase(), sub = /setInternalSubTab\((\w+)\)/.exec(seq);
    names.set(name, (names.get(name) || 0) + 1); // đếm cả mục đang ẩn, để tên không đổi theo quyền
    const open = !el.classList.contains('hidden') && !wrap?.classList.contains('hidden') && (!sub || canAccessInternalSubTab(currentUser, sub[1]));
    items.push({ key: seq, group, icon, label, open, run: () => cspRunSeq(seq) });
  });
  items.forEach(x => { if (x.group !== 'Chung' && names.get(x.label.toLowerCase()) > 1) x.label += ` (${x.group})`; }); // "Phê Duyệt", "Báo Cáo" có ở nhiều nhóm
  return [...QUICK_TASKS.filter(t => t.can(currentUser)).map(t => ({ ...t, group: 'Mở thẳng việc hay làm' })), ...items.filter(x => x.open)];
}
const getShortcutKeys = () => (Array.isArray(currentUser?.dashboardShortcuts) ? currentUser.dashboardShortcuts : []);
async function saveShortcuts(keys) {
  const who = currentUser.username, res = await fetch('/api/auth/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dashboardShortcuts: keys }) });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Không lưu được, vui lòng thử lại');
  if (currentUser?.username === who) currentUser.dashboardShortcuts = d.dashboardShortcuts || [];
}

// Đếm mục hay mở để gợi ý: chỉ nằm trên trình duyệt này, theo từng tài khoản, không gửi lên máy chủ.
const shortcutCountKey = () => `hws_nav_count_${currentUser?.username || ''}`;
function getShortcutCounts() { try { const c = JSON.parse(localStorage.getItem(shortcutCountKey())); return c && typeof c === 'object' ? c : {}; } catch (e) { return {}; } }
function countShortcutUse(key) { if (!currentUser) return; const c = getShortcutCounts(); c[key] = (Number(c[key]) || 0) + 1; try { localStorage.setItem(shortcutCountKey(), JSON.stringify(c)); } catch (e) { /* chỉ mất phần gợi ý */ } }
document.querySelector('nav')?.addEventListener('click', (e) => {
  const el = e.target.closest('.sidebar-item[data-op="switchTab"], .sidebar-subitem[data-op-seq]'); if (!el) return;
  countShortcutUse(el.dataset.opSeq ? el.dataset.opSeq.split('|').filter(p => !/^close\w+Dropdown\(\)$/.test(p)).join('|') : `switchTab(${el.dataset.arg0})`);
}, true);
function suggestShortcuts(catalog) {
  const c = getShortcutCounts(), used = catalog.filter(x => c[x.key] > 0).sort((a, b) => c[b.key] - c[a.key]).slice(0, SHORTCUT_SUGGEST);
  return used.length ? { used: true, items: used } : { used: false, items: catalog.filter(x => x.key.startsWith('task:')).slice(0, SHORTCUT_SUGGEST) };
}

function renderDashboardShortcuts() {
  const box = document.getElementById('dashboardShortcuts'); if (!box || !currentUser) return;
  const catalog = buildShortcutCatalog(), byKey = new Map(catalog.map(x => [x.key, x])), list = getShortcutKeys().map(k => byKey.get(k)).filter(Boolean);
  if (!list.length) {
    const s = suggestShortcuts(catalog);
    box.innerHTML = `<div class="bg-white border border-gray-200 rounded-xl p-4 text-sm"><p class="text-gray-900 font-semibold">Chọn các chức năng bạn hay dùng để mở ngay từ trang chủ.</p>${s.items.length ? `<p class="text-gray-600 mt-1">${s.used ? 'Gợi ý theo những mục bạn mở nhiều nhất trên máy này:' : 'Gợi ý:'}</p>` : ''}<div class="flex flex-wrap gap-2 mt-3">${s.items.map(x => `<button type="button" data-op="addDashboardShortcut" data-arg0="${escapeHtml(x.key)}" class="border border-gray-300 rounded-full px-3 py-1.5 font-semibold text-gray-800 bg-white hover:bg-gray-50">+ ${x.icon} ${escapeHtml(x.label)}</button>`).join('')}<button type="button" data-op="openDashboardCustomizeModal" class="bg-blue-600 hover:bg-blue-700 text-white rounded-full px-3 py-1.5 font-bold">Chọn chức năng</button></div></div>`;
    return;
  }
  box.innerHTML = `<div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">${list.map(x => `<button type="button" data-op="openDashboardShortcut" data-arg0="${escapeHtml(x.key)}" class="shortcut-tile"><span class="shortcut-icon" aria-hidden="true">${x.icon}</span><span class="min-w-0">${escapeHtml(x.label)}</span></button>`).join('')}${list.length < SHORTCUT_MAX ? '<button type="button" data-op="openDashboardCustomizeModal" class="shortcut-tile shortcut-add">+ Thêm lối tắt</button>' : ''}</div>`;
}
function openDashboardShortcut(key) {
  const x = buildShortcutCatalog().find(i => i.key === key);
  if (!x) { alert('Bạn không còn quyền mở chức năng này.'); return renderDashboardShortcuts(); }
  countShortcutUse(key); return x.run();
}
async function addDashboardShortcut(key) {
  const keys = getShortcutKeys(); if (keys.includes(key)) return;
  try { await saveShortcuts([...keys, key]); } catch (err) { return alert(`⛔ ${err.message}`); } renderDashboardShortcuts();
}

// ===== Cửa sổ Tuỳ chỉnh: tab Truy cập nhanh. Thay đổi giữ trong shortcutEdit, bấm Xong mới lưu một lần. =====
let shortcutEdit = null; // { keys, first, q }
const shortcutShown = () => { const ok = new Set(shortcutEdit.catalog.map(x => x.key)); return shortcutEdit.keys.filter(k => ok.has(k)); };
function setDashboardCustomizeTab(tab) {
  for (const [k, id] of [['QUICK', 'dashCustomQuick'], ['CARDS', 'dashCustomCards']]) document.getElementById(id).classList.toggle('hidden', k !== tab);
  document.querySelectorAll('#dashCustomTabs button').forEach(b => { const on = b.dataset.arg0 === tab; b.setAttribute('aria-current', on ? 'true' : 'false'); b.className = `pb-2 border-b-4 ${on ? 'font-bold border-blue-600 text-blue-700' : 'font-semibold border-transparent text-gray-600 hover:text-gray-900'}`; });
}
function startShortcutEdit() {
  shortcutEdit = { catalog: buildShortcutCatalog(), keys: [...getShortcutKeys()], first: getShortcutKeys().join('\n'), q: '' };
  document.getElementById('shortcutFind').value = ''; document.getElementById('shortcutMsg').textContent = ''; setDashboardCustomizeTab('QUICK'); drawShortcutChoices(); drawShortcutPicked();
}
function drawShortcutChoices() {
  const words = listFindNorm(shortcutEdit.q).split(/\s+/).filter(Boolean), groups = new Map();
  shortcutEdit.catalog.filter(x => { const t = listFindNorm(`${x.group} ${x.label}`); return words.every(w => t.includes(w)); }).forEach(x => groups.set(x.group, [...(groups.get(x.group) || []), x]));
  document.getElementById('shortcutChoices').innerHTML = [...groups].map(([g, l]) => `<div><div class="font-bold text-gray-900 mb-1">${escapeHtml(g)}</div><div class="grid grid-cols-1 sm:grid-cols-2 gap-x-3">${l.map(x => `<label class="flex items-center gap-2 py-1 cursor-pointer"><input type="checkbox" class="w-4 h-4 shrink-0" ${shortcutEdit.keys.includes(x.key) ? 'checked' : ''} data-op-change="toggleShortcut" data-arg0="${escapeHtml(x.key)}" data-arg-el="1"><span>${x.icon} ${escapeHtml(x.label)}</span></label>`).join('')}</div></div>`).join('') || '<p class="text-gray-600">Không có chức năng nào khớp.</p>';
}
function drawShortcutPicked() {
  const shown = shortcutShown(), byKey = new Map(shortcutEdit.catalog.map(x => [x.key, x])), btn = 'border border-gray-300 rounded w-8 h-8 bg-white disabled:opacity-40 shrink-0';
  document.getElementById('shortcutCount').textContent = `Đang hiện (${shown.length}/${SHORTCUT_MAX})`;
  document.getElementById('shortcutPicked').innerHTML = shown.map((k, i) => { const x = byKey.get(k), name = escapeHtml(x.label), arg = `data-arg0="${escapeHtml(k)}"`; return `<div draggable="true" data-key="${escapeHtml(k)}" class="flex items-center gap-1.5 border border-gray-200 rounded px-2 py-1 bg-gray-50"><span class="text-gray-500 cursor-move" aria-hidden="true">⠿</span><span class="flex-1 min-w-0 font-semibold text-gray-800">${x.icon} ${name}</span><button type="button" data-op="moveShortcut" ${arg} data-arg1="-1" ${i ? '' : 'disabled'} aria-label="Đưa ${name} lên" class="${btn}">↑</button><button type="button" data-op="moveShortcut" ${arg} data-arg1="1" ${i < shown.length - 1 ? '' : 'disabled'} aria-label="Đưa ${name} xuống" class="${btn}">↓</button><button type="button" data-op="removeShortcut" ${arg} aria-label="Bỏ ${name}" class="w-8 h-8 text-red-700 font-bold shrink-0">✕</button></div>`; }).join('') || '<p class="text-gray-600">Chưa chọn chức năng nào.</p>';
}
function findShortcut(q) { shortcutEdit.q = q; drawShortcutChoices(); }
function toggleShortcut(key, el) {
  const msg = document.getElementById('shortcutMsg'); msg.textContent = '';
  if (el.checked && shortcutShown().length >= SHORTCUT_MAX) { el.checked = false; msg.textContent = `Chọn tối đa ${SHORTCUT_MAX} chức năng. Bỏ bớt một mục rồi chọn lại.`; return; }
  shortcutEdit.keys = shortcutEdit.keys.filter(k => k !== key); if (el.checked) shortcutEdit.keys.push(key); drawShortcutPicked();
}
function removeShortcut(key) {
  const at = shortcutShown().indexOf(key); shortcutEdit.keys = shortcutEdit.keys.filter(k => k !== key); drawShortcutPicked(); drawShortcutChoices();
  const left = document.querySelectorAll('#shortcutPicked [data-op="removeShortcut"]'); (left[Math.min(at, left.length - 1)] || document.getElementById('dashCustomBox')).focus();
}
function clearShortcuts() { shortcutEdit.keys = []; drawShortcutPicked(); drawShortcutChoices(); }
// Đổi chỗ trong phần đang thấy; khoá của chức năng đang bị thu quyền giữ nguyên ở cuối để có quyền lại thì hiện lại.
function placeShortcut(key, to) {
  const shown = shortcutShown(), from = shown.indexOf(key); if (from < 0 || to < 0 || to >= shown.length || from === to) return;
  shown.splice(to, 0, shown.splice(from, 1)[0]); shortcutEdit.keys = [...shown, ...shortcutEdit.keys.filter(k => !shown.includes(k))]; drawShortcutPicked();
}
// Danh sách vẽ lại nên trả con trỏ về đúng nút vừa bấm; nút đó hết tác dụng (đã ở đầu hoặc cuối) thì sang nút ngược chiều.
function moveShortcut(key, step) {
  placeShortcut(key, shortcutShown().indexOf(key) + Number(step));
  const row = [...document.querySelectorAll('#shortcutPicked [data-key]')].find(r => r.dataset.key === key), btn = (s) => row?.querySelector(`[data-op="moveShortcut"][data-arg1="${s}"]`), b = btn(step); (b && !b.disabled ? b : btn(-step))?.focus();
}
{
  const list = document.getElementById('shortcutPicked'), rowOf = (e) => e.target.closest?.('[data-key]'); let drag = null;
  list?.addEventListener('dragstart', (e) => { drag = rowOf(e)?.dataset.key || null; if (drag) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag); } });
  list?.addEventListener('dragover', (e) => { if (drag) e.preventDefault(); });
  list?.addEventListener('drop', (e) => { const to = rowOf(e)?.dataset.key; if (!drag) return; e.preventDefault(); if (to) placeShortcut(drag, shortcutShown().indexOf(to)); drag = null; });
  list?.addEventListener('dragend', () => { drag = null; });
}
// Lưu khi đóng. Lưu lỗi thì giữ cửa sổ để không mất lựa chọn.
async function saveShortcutEdit() {
  if (!shortcutEdit) return true; const { first } = shortcutEdit, shown = shortcutShown(), keys = [...shown, ...shortcutEdit.keys.filter(k => !shown.includes(k))], msg = document.getElementById('shortcutMsg'), box = document.getElementById('dashCustomBox'); // mục đang thấy lên đầu, máy chủ có cắt bớt thì cắt mục đang ẩn
  if (shortcutEdit.keys.join('\n') !== first) {
    box.inert = true; msg.textContent = ''; // đang lưu thì khoá cả cửa sổ, không để chọn thêm rồi mất
    try { await saveShortcuts(keys); } catch (err) { setDashboardCustomizeTab('QUICK'); msg.textContent = `Chưa lưu được: ${err.message}`; return false; } finally { box.inert = false; }
  }
  shortcutEdit = null; return true;
}
function discardDashboardCustomize() { if (document.getElementById('dashCustomBox').inert) return; shortcutEdit = null; return closeDashboardCustomizeModal(); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.getElementById('dashboardCustomizeModal').classList.contains('hidden')) discardDashboardCustomize(); });
