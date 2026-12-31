// module-conghop.js — Nhân Sự > Công & Phép (Đợt 3/4 module Nhân Sự, Phần E tài liệu thiết kế gốc). Xem
// lib/attendance.js đầu file phía server cho toàn bộ điều chỉnh so với tài liệu gốc. 4 khối con, ẩn/hiện
// theo quyền (renderHrAttendanceModule()):
//   SELF    - "Của Tôi": mở cho MỌI người có module "hr" (canAccessHrAttendanceModule() ở core.js) — tự
//             xem chấm công/phép năm/nộp đơn nghỉ phép/lịch phân ca của CHÍNH MÌNH.
//   APPROVE - Duyệt nghỉ phép, giải trình, làm thêm: người duyệt theo Cấu Hình > Quy Trình Duyệt (máy chủ tính, lib/attendanceFlow.js).
//   ROSTER  - "Phân Ca Siêu Thị": Quản Lý Siêu Thị (hrShiftRosterManage lập lịch / hrShiftRosterImport up file; duyệt đổi ca
//             theo Quy Trình Duyệt, không cần quyền) + HR/admin (cả 2).
//   MANAGE  - "Quản Lý": HR (hrAttendanceManage) — bảng công toàn công ty, chốt làm thêm, nghỉ phép & nghỉ bù, lượt chấm gốc.
//   REPORT  - "Báo Cáo": xem module-conghop-phep.js.
//   CONFIG  - "Cấu Hình": cùng quyền với MANAGE — giờ hành chính/ngày lễ/mẫu ca/hệ số làm thêm/máy chấm công.
// Toàn bộ collection dbo.Records (attendanceRecords/leaveBalances/leaveRequests/shiftRoster/
// shiftSwapRequests) đã được SERVER lọc quyền xem sẵn trong GET /api/data (xem routes/data.js) — client
// chỉ cần lọc thêm theo "của tôi" (so DB.myEmployeeCode) hoặc hiển thị nguyên những gì server đã trả về,
// KHÔNG cần tự lọc lại quyền xem (đã đúng phạm vi từ server).
const HAC_LEAVE_TYPE_LABELS = { ANNUAL: 'Phép năm', UNPAID: 'Nghỉ không lương', SICK: 'Nghỉ ốm', PERSONAL: 'Nghỉ việc riêng', HOURLY: 'Nghỉ theo giờ', COMP: 'Nghỉ bù', COMP_HOURLY: 'Nghỉ bù theo giờ' };
const HAC_LEAVE_STATUS_LABELS = {
  PENDING: '<span class="text-amber-600 font-bold">⏳ Chờ duyệt</span>',
  APPROVED: '<span class="text-green-700 font-bold">✅ Đã duyệt</span>',
  REJECTED: '<span class="text-red-600 font-bold">⛔ Từ chối</span>',
  CANCELLED: '<span class="text-gray-400 font-bold">🚫 Đã huỷ</span>'
};
const HAC_RECORD_TYPE_LABELS = {
  WORK: 'Đi làm', LEAVE_PAID: 'Nghỉ phép năm', LEAVE_UNPAID: 'Nghỉ không lương',
  SICK_LEAVE: 'Nghỉ ốm', LEAVE_PERSONAL: 'Nghỉ việc riêng', BUSINESS_TRIP: 'Công tác', OVERTIME: 'Tăng ca'
};
const HAC_ROSTER_STATUS_LABELS = {
  SCHEDULED: '<span class="text-green-700 font-bold">Đã xếp lịch</span>',
  SWAPPED: '<span class="text-blue-700 font-bold">Đã đổi ca</span>',
  CANCELLED: '<span class="text-gray-400 font-bold">Đã huỷ</span>'
};
const HAC_SWAP_STATUS_LABELS = {
  PENDING: '<span class="text-amber-600 font-bold">⏳ Chờ duyệt</span>',
  APPROVED: '<span class="text-green-700 font-bold">✅ Đã duyệt</span>',
  REJECTED: '<span class="text-red-600 font-bold">⛔ Từ chối</span>'
};

let activeHrAttendanceView = 'SELF';

function canManageHacAttendance(user) { return !!(user?.perms?.admin || user?.perms?.hrAttendanceManage); }
// Ai được chọn duyệt trong Quy Trình Duyệt thì thấy tab này, không cần cấp quyền riêng.
const canOpenHacApprove = (user) => canApproveHacLeave(user) || !!DB.myAttendanceApprover;
function canApproveHacLeave(user) { return !!(user?.perms?.admin || user?.perms?.hrAttendanceManage); }
function canManageHacRoster(user) { return !!(user?.perms?.admin || user?.perms?.hrAttendanceManage || user?.perms?.hrShiftRosterManage); }
// Lịch và up file của mọi siêu thị cần cả tab Quản Lý (khớp routes/shiftRosterImport.js).
function isHacRosterCompanyWide(user) { return !!(user?.perms?.admin || (user?.perms?.hrAttendanceManage && hasModuleAccess(user, 'hrAttendanceManageTab'))); }
// Báo Cáo: Quản Lý Công/Phép và Quản Trị xem toàn công ty; quyền hrAttendanceReport xem đơn vị của mình (khớp routes/annualLeave.js).
function canViewHacReport(user) { return (hasModuleAccess(user, 'hrAttendanceManageTab') && canManageHacAttendance(user)) || !!(user?.perms?.hrAttendanceReport && user.dept); }
function canImportHacRoster(user) { return isHacRosterCompanyWide(user) || !!user?.perms?.hrShiftRosterImport; }
// Bảng xếp lịch theo mục con Lịch Trực/Ca; duyệt đổi ca thì không, chỉ cần có tên trong Quy Trình Duyệt (v33.28).
function canViewHacRosterGrid(user) { return hasModuleAccess(user, 'hrAttendanceRosterTab') && (canImportHacRoster(user) || !!user?.perms?.hrShiftRosterManage); }
// Quản lý theo Quy Trình Duyệt cũng duyệt đổi ca, không cần quyền riêng: máy chủ đánh dấu canDecide trên từng yêu cầu (lib/recordViewScope.js).
function canApproveHacSwap(user) { return !!(user?.perms?.hrAttendanceManage || (DB.myAttendanceApprover && (user?.posType === 'STORE' || (DB.shiftSwapRequests || []).some(s => s.canDecide)))); }

// Nghỉ Phép: máy chủ trả sẵn những người đang phải duyệt đơn này (bước quản lý hoặc Nhân Sự).
const resolveHacLeaveEmailRecipients = (item) => item?.waitingUsernames || [];
function emailHacLeaveApprovers(item, creator, stepName) {
  const to = resolveHacLeaveEmailRecipients(item);
  if (!to.length) return;
  notifyUsersByEmail('HR_LEAVE', 'NOTIFY_APPROVAL_NEEDED', item.id, to,
    `[VPDT] Đơn nghỉ phép của ${creator.name} cần bạn phê duyệt`,
    buildApprovalNeededEmailBody({
      ticketType: 'Nghỉ Phép', ticketNumber: String(item.id),
      summary: `${hacLeaveName(item)} (${formatDateVN(item.fromDate)}${item.toDate !== item.fromDate ? ` – ${formatDateVN(item.toDate)}` : ''}${item.startTime ? `, ${item.startTime} – ${item.endTime}` : ''})${item.reason ? ' — ' + item.reason : ''}`,
      creatorName: creator.name, creatorDept: creator.dept, createdAt: item.createdAt, stepName
    }));
}
// Đổi Ca: máy chủ trả sẵn người duyệt (quản lý theo Quy Trình Duyệt + Nhân Sự).
function resolveHacSwapEmailRecipients(item) {
  if (Array.isArray(item?.waitingUsernames)) return item.waitingUsernames;
  return DB.moduleApproverUsernames?.hrAttendanceManage || [];
}

// "Xem Quy Trình" cho 2 modal tự phục vụ (Đăng Ký Nghỉ/Xin Đổi Ca) — Công&Phép KHÔNG có dept-
// workflow nhiều bước, mỗi loại chỉ 1 cờ quyền phẳng toàn công ty (+ hrAttendanceManage luôn duyệt
// được cả 2), dùng openSimpleApproverPreviewModal() thay vì openGenericWorkflowPreviewModal().
async function previewHacLeaveWorkflow() {
  let d;
  try { d = await hacLeaveApi('/approvers'); } catch (err) { return alert('⛔ ' + err.message); }
  const line = (l) => l.map((x, i) => `Bước ${i + 1}: ${x}`).join(' → ');
  openSimpleApproverPreviewModal('🔍 Người Duyệt Nghỉ Phép', d.longChain ? `Nghỉ từ ${d.longDays} ngày trở xuống: ${line(d.chain)}. Nghỉ trên ${d.longDays} ngày: ${line(d.longChain)}` : line(d.chain),
    d.usernames, 'Chưa có ai duyệt được phiếu của bạn, vui lòng liên hệ Nhân Sự.');
}
async function previewHacSwapWorkflow() {
  let d;
  try { d = await hacLeaveApi('/approvers?kind=SWAP'); } catch (err) { return alert('⛔ ' + err.message); }
  openSimpleApproverPreviewModal('🔍 Người Duyệt Đổi Ca', 'Một người trong danh sách duyệt là xong', d.usernames, 'Chưa có ai duyệt được yêu cầu đổi ca của bạn, vui lòng liên hệ Nhân Sự.');
}
// SHIFT_BASED cho CHÍNH người xem — dùng luôn currentUser.posType (đúng ĐÚNG khuôn
// resolveWorkModelForEmployeeCode() phía server áp dụng cho tài khoản đã liên kết, xem lib/attendance.js).
// Giờ của mẫu ca; ca gãy có 2 buổi, ca đêm tan vào sáng hôm sau.
function hacShiftTimes(t) {
  const one = (a, b) => `${a}-${b}${b < a ? ' (hôm sau)' : ''}`;
  return one(t.startTime, t.endTime) + (t.startTime2 ? `, ${one(t.startTime2, t.endTime2)}` : '');
}
function hacMyWorkModel() { return currentUser?.posType === 'STORE' ? 'SHIFT_BASED' : 'OFFICE_HOURS'; }

// Kiểm lại hồ sơ gắn với tài khoản mỗi lần mở màn (v33.65). Đổi so với lúc đăng nhập thì tải lại dữ liệu rồi vẽ lại; không hỏi được máy chủ thì giữ nguyên như cũ.
let hacLinkCheck = null;
function checkHacLink() {
  const who = currentUser?.username;
  if (hacLinkCheck?.who === who) return hacLinkCheck.job;
  const check = hacLinkCheck = { who };
  return check.job = (async () => {
    const mine = await hacBoardApi('/me');
    if (!('employeeCode' in mine) || currentUser?.username !== who) return;
    document.getElementById('hacSelfNoProfile').textContent = mine.hasProfile
      ? 'ℹ️ Hồ sơ nhân sự của bạn chưa có Mã nhân viên. Vui lòng liên hệ Nhân Sự để được bổ sung.'
      : 'ℹ️ Tài khoản của bạn chưa liên kết hồ sơ nhân sự nào. Vui lòng liên hệ Nhân Sự để được liên kết, rồi mở lại màn này.';
    if ((DB.myEmployeeCode || null) === mine.employeeCode) return;
    delete _loadedDataGroups.attendance; _settledDataGroups.delete('attendance');
    await Promise.all([initDatabase(currentUser, { silent: true }), loadDataGroup('attendance')]);
    if (currentUser?.username !== who) return;
    DB.myEmployeeCode = mine.employeeCode;
    const self = (DB.users || []).find(u => u.username === who); // liên kết hồ sơ có thể đổi phòng ban, chức danh, khối của tài khoản
    if (self) ['dept', 'jobTitle', 'posType'].forEach(k => { if (self[k] !== undefined) currentUser[k] = self[k]; });
    applyNavVisibility(currentUser);
    // Chỉ vẽ lại Của Tôi: đang ở tab khác thì không đụng vào phần đang gõ, bấm sang Của Tôi sẽ thấy dữ liệu mới.
    if (activeHrAttendanceView === 'SELF' && !document.getElementById('hrAttendanceSection').classList.contains('hidden')) renderHrAttendanceModule();
  })().catch(err => console.warn('Công & Phép: chưa kiểm lại được liên kết hồ sơ —', err.message)).finally(() => { if (hacLinkCheck === check) hacLinkCheck = null; });
}

function renderHrAttendanceModule() {
  initHacCards();
  checkHacLink();
  // Mục 0 (10/2026): AND thêm checkbox hrAttendanceSelf/ApproveTab/RosterTab/ManageTab.
  const canSelf = hasModuleAccess(currentUser, 'hrAttendanceSelf');
  const canApprove = canOpenHacApprove(currentUser);
  const canRoster = canViewHacRosterGrid(currentUser) || canApproveHacSwap(currentUser);
  const canManageView = hasModuleAccess(currentUser, 'hrAttendanceManageTab') && canManageHacAttendance(currentUser), canReport = canViewHacReport(currentUser);
  document.getElementById('btnHacViewReport').classList.toggle('hidden', !canReport);
  document.getElementById('btnHacViewSelf').classList.toggle('hidden', !canSelf);
  document.getElementById('btnHacViewApprove').classList.toggle('hidden', !canApprove);
  document.getElementById('btnHacViewRoster').classList.toggle('hidden', !canRoster);
  ['btnHacViewManage', 'btnHacViewConfig'].forEach(id => document.getElementById(id).classList.toggle('hidden', !canManageView));
  const hacViewOrder = [['SELF', canSelf], ['APPROVE', canApprove], ['ROSTER', canRoster], ['MANAGE', canManageView], ['REPORT', canReport], ['CONFIG', canManageView]];
  const curHacView = hacViewOrder.find(([v]) => v === activeHrAttendanceView);
  if (!curHacView || !curHacView[1]) {
    const fallback = hacViewOrder.find(([, ok]) => ok);
    activeHrAttendanceView = fallback ? fallback[0] : activeHrAttendanceView;
  }
  setHrAttendanceView(activeHrAttendanceView);
}

// Tab con của "Quản Lý" và "Cấu Hình": hai tab lớn dùng chung khung #hacViewManage, khác nhau danh sách tab con. Xem PANE_GROUPS ở core.js.
PANE_GROUPS.hrAttendance = {
  barId: 'hacManagePaneBar', rootId: 'hacViewManage', tab: () => activeHrAttendanceView,
  panes: {
    MANAGE: [['ATTENDANCE', '🕐 Bảng Công'], ['OTSETTLE', '⏱️ Chốt Làm Thêm'], ['ABSENCE', '🚫 Vắng Không Đơn'], ['LEAVEREQ', '📄 Đơn Nghỉ'], ['LEAVE', '🌴 Nghỉ Phép & Nghỉ Bù'], ['OTCOMP', '🌙 Quỹ Nghỉ Bù'], ['PUNCH', '🧾 Lượt Chấm Gốc'], ['SELFEDIT', '⚠️ Cảnh Báo Sửa Công']],
    CONFIG: [['HOURS', '🏢 Giờ Hành Chính'], ['HOASSIGN', '👥 Gán Ca'], ['FLEX', '🍼 Đi Muộn, Về Sớm'], ['SATURDAY', '📅 Làm Thứ 7'], ['HOLIDAYS', '🎉 Ngày Lễ'], ['SHIFT', '🕒 Mẫu Ca'], ['POLICY', '🌴 Quy Định Phép'], ['LEAVETYPE', '🗂️ Loại Nghỉ'], ['FLOW', '✅ Quy Trình Duyệt'], ['OTCONFIG', '📐 Hệ Số Làm Thêm'], ['DEVICE', '🔗 Máy Chấm Công']]
  },
  onShow: { ABSENCE: () => loadHacAbsences(), SELFEDIT: () => loadHacSelfEdits(), LEAVEREQ: () => loadHacLeaveFiling(), LEAVE: () => loadHacMgrLeave(), POLICY: () => loadHacPolicy(), LEAVETYPE: () => loadHacLeaveTypes(), HOURS: () => loadHacShifts(), HOASSIGN: () => loadHacShifts(), FLEX: () => loadHacShifts(), FLOW: () => loadHacFlow(), OTSETTLE: () => loadHacOtSettle(), OTCOMP: () => loadHacOtComp(), OTCONFIG: () => loadHacOtConfig() }
};
// Điện thoại: mỗi dòng của các bảng này hiện thành một thẻ, nút bấm nằm ngay trong thẻ (kiểu .hws-cards ở app.css). Nhãn từng dòng lấy từ tiêu đề cột.
const HAC_CARD_TABLES = ['hacSelfAttendanceBody', 'hacSelfLeaveRequestBody', 'hacPlanBody', 'hacOtSelfBody', 'hacSelfRosterBody', 'hacApproveLeaveBody', 'hacExplainBody', 'hacOtPendingBody', 'hacSwapBody'];
function initHacCards() {
  HAC_CARD_TABLES.forEach(id => {
    const body = document.getElementById(id), table = body?.closest('table'); if (!table || table.classList.contains('hws-cards')) return;
    const label = () => { const heads = [...table.tHead.rows[0].cells].map(c => c.textContent.trim()); [...body.rows].forEach(tr => [...tr.cells].forEach((td, i) => { if (td.colSpan === 1) td.dataset.label = heads[i] || ''; td.classList.toggle('hws-none', !td.textContent.trim() && !td.children.length); })); };
    table.classList.add('hws-cards'); label(); new MutationObserver(label).observe(body, { childList: true });
  });
}
let hacOtPending = null; // null = chưa tải
PANE_GROUPS.hrSelf = {
  barId: 'hacSelfPaneBar', rootId: 'hacViewSelf', tab: () => activeHrAttendanceView,
  panes: { SELF: [['BOARD', '📋 Bảng Công & Giải Trình'], ['LEAVE', '🌴 Nghỉ Phép'], ['PLAN', '⏰ Đi Muộn, Về Sớm'], ['OVERTIME', '⏱️ Làm Thêm'], ['ROSTER', '📅 Lịch Phân Ca']] }
};
let hacPendingExplains = null; // null = chưa tải
PANE_GROUPS.hrApprove = {
  barId: 'hacApprovePaneBar', rootId: 'hacViewApprove', tab: () => activeHrAttendanceView,
  panes: { APPROVE: [['LEAVE', '🌴 Đơn Nghỉ Phép'], ['EXPLAIN', '✍️ Giải Trình, Đi Muộn Về Sớm'], ['OVERTIME', '⏱️ Đơn Làm Thêm']] },
  pending: () => ({ LEAVE: (DB.leaveRequests || []).filter(r => r.status === 'PENDING' && r.myAction === 'TURN').length, EXPLAIN: hacExplainGroups((hacPendingExplains || []).filter(r => r.myAction === 'TURN')).length + (hacPendingExplains || []).filter(r => r.myAction === 'TURN' && r.explain.plan).length, OVERTIME: (hacOtPending || []).filter(r => r.myAction === 'TURN').length })
};
PANE_GROUPS.hrRoster = {
  barId: 'hacRosterPaneBar', rootId: 'hacViewRoster', tab: () => activeHrAttendanceView,
  panes: { ROSTER: [['ROSTER', '📅 Lịch Phân Ca'], ['SWAP', '🔄 Yêu Cầu Đổi Ca']] },
  // Không đếm đơn của chính mình (server không cho tự duyệt), giống Trung tâm Phê Duyệt.
  pending: () => ({ SWAP: (DB.shiftSwapRequests || []).filter(s => s.status === 'PENDING' && s.canDecide !== false && (!DB.myEmployeeCode || ![s.requesterEmployeeCode, s.targetEmployeeCode].includes(DB.myEmployeeCode))).length })
};
const HAC_VIEW_IDS = { SELF: 'Self', APPROVE: 'Approve', ROSTER: 'Roster', MANAGE: 'Manage', REPORT: 'Report', CONFIG: 'Config' };
const hacViewRootId = (v) => `hacView${v === 'CONFIG' ? 'Manage' : HAC_VIEW_IDS[v]}`;
function setHrAttendanceView(view) {
  // LỖ HỔNG THẬT ĐÃ VÁ (10/2026, phát hiện qua rà soát phân quyền/module-visibility): hàm này TRƯỚC ĐÂY
  // tin tưởng mù quáng tham số `view`, chỉ renderHrAttendanceModule() (gọi trước đó) mới lọc theo quyền
  // — gọi THẲNG setHrAttendanceView('MANAGE') (VD từ console trình duyệt, không cần request mạng nào)
  // bỏ qua hoàn toàn lớp lọc đó, hiện ngay dữ liệu "Quản Lý & Cấu Hình" (chấm công/phép năm TOÀN CÔNG
  // TY, đã nằm sẵn trong DB.attendanceRecords ở trình duyệt của MỌI user có flat perm hrAttendanceManage
  // dù Mục 0 hrAttendanceManageTab đang tắt) cho người không có quyền xem view đó. Tự tính lại đúng view
  // được phép NGAY TRONG hàm này, không phụ thuộc renderHrAttendanceModule() đã lọc trước hay chưa —
  // cùng khuôn "không tin bất kỳ nơi gọi nào" đã áp cho setBudgetLineTab()/setOperationStoreSubTab()/
  // setItSupportSubTab()/setInternalSubTab().
  const hacViewAllowed = {
    SELF: hasModuleAccess(currentUser, 'hrAttendanceSelf'),
    APPROVE: canOpenHacApprove(currentUser),
    ROSTER: canViewHacRosterGrid(currentUser) || canApproveHacSwap(currentUser),
    MANAGE: hasModuleAccess(currentUser, 'hrAttendanceManageTab') && canManageHacAttendance(currentUser)
  };
  hacViewAllowed.CONFIG = hacViewAllowed.MANAGE;
  hacViewAllowed.REPORT = canViewHacReport(currentUser);
  if (!hacViewAllowed[view]) {
    const fallback = ['SELF', 'APPROVE', 'ROSTER', 'MANAGE', 'REPORT', 'CONFIG'].find(v => hacViewAllowed[v]);
    if (!fallback) return; // Không có quyền vào BẤT KỲ view nào — không vẽ/hiện gì cả.
    view = fallback;
  }
  activeHrAttendanceView = view;
  Object.entries(HAC_VIEW_IDS).forEach(([v, id]) => {
    if (v !== 'CONFIG') document.getElementById(hacViewRootId(v)).classList.toggle('hidden', hacViewRootId(v) !== hacViewRootId(view));
    const btn = document.getElementById(`btnHacView${id}`);
    if (!btn) return;
    btn.classList.toggle('bg-teal-600', v === view);
    btn.classList.toggle('text-white', v === view);
    btn.classList.toggle('bg-gray-100', v !== view);
    btn.classList.toggle('text-gray-700', v !== view);
  });
  if (view === 'SELF') renderHacSelfView();
  else if (view === 'APPROVE') {
    document.getElementById('hacSubstituteWrap').classList.toggle('hidden', !currentUser?.perms?.hrAttendanceManage);
    renderHacApproveView();
    loadHacPendingExplains();
    loadHacOtPending();
  }
  else if (view === 'ROSTER') renderHacRosterView();
  else if (view === 'MANAGE') renderHacManageView();
  else if (view === 'CONFIG') renderHacConfigView();
  else if (view === 'REPORT') renderHacReportView();
  renderPaneBar('hrAttendance');
  // Vào lại tab lớn thì mở đúng tab con đã nhớ: tab con đó cũng phải tự tải dữ liệu như khi bấm vào.
  if (view === 'MANAGE' || view === 'CONFIG') PANE_GROUPS.hrAttendance.onShow[document.querySelector('#hacManagePaneBar [aria-current]')?.dataset.arg1]?.();
}

// ===================== "Của Tôi" =====================
function renderHacSelfView() {
  const myCode = DB.myEmployeeCode;
  document.getElementById('hacSelfNoProfile').classList.toggle('hidden', !!myCode);
  document.getElementById('hacSelfBody').classList.toggle('hidden', !myCode);
  if (!myCode) return void checkHacLink();

  const workModel = hacMyWorkModel();
  document.getElementById('hacSelfWorkModel').textContent = workModel === 'SHIFT_BASED' ? '🏬 Siêu Thị (theo ca)' : '🏢 Văn Phòng (giờ hành chính)';

  loadHacMyLeave();
  loadHacSelfBoard();
  loadHacOtSelf();
  loadHacPlans();

  const lrList = (DB.leaveRequests || []).filter(r => r.employeeCode === myCode).sort((a, b) => b.fromDate.localeCompare(a.fromDate));
  const lrBody = document.getElementById('hacSelfLeaveRequestBody');
  document.getElementById('hacSelfLeaveRequestEmpty').classList.toggle('hidden', lrList.length > 0);
  lrBody.innerHTML = lrList.map(r => {
    const canCancel = r.status === 'PENDING' || (r.status === 'APPROVED' && r.fromDate > hacLocalDay(new Date()));
    return `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-2">${escapeHtml(hacLeaveName(r))}${hacFromExplain(r)}${hacLeaveFiles(r, true)}</td>
      <td class="p-2">${escapeHtml(formatDateVN(r.fromDate))}</td>
      <td class="p-2">${escapeHtml(formatDateVN(r.toDate))}</td>
      <td class="p-2">${hacLeaveAmount(r)}</td>
      <td class="p-2">${HAC_LEAVE_STATUS_LABELS[r.status] || escapeHtml(r.status)}${r.status === 'REJECTED' && r.rejectReason ? `<div class="text-[11px] text-red-700">Lý do: ${escapeHtml(r.rejectReason)}</div>` : ''}${hacStepText(r)}</td>
      <td class="p-2">${['PENDING', 'APPROVED'].includes(r.status) && ['PERSONAL', 'SICK', 'MATERNITY'].includes(r.leaveType) ? `<button type="button" data-op="addHacLeaveFiles" data-arg0="${r.id}" class="bg-white border px-2 py-1 rounded text-[11px] font-bold hover:bg-gray-50 mr-1">📎 Thêm Giấy Tờ</button>` : ''}${hacAnswerBtn('LEAVE', r)} ${hacLeavePrintBtn(r)} ${canCancel ? `<button type="button" data-op="cancelHacLeaveRequest" data-arg0="${r.id}" class="bg-gray-200 text-gray-700 px-2 py-1 rounded text-[11px] font-bold hover:bg-gray-300">Huỷ Đơn</button>` : ''}</td>
    </tr>
  `; }).join('');

  const rosterWrap = document.getElementById('hacSelfRosterWrap');
  rosterWrap.classList.toggle('hidden', workModel !== 'SHIFT_BASED');
  if (workModel === 'SHIFT_BASED') {
    const today = hacLocalDay(new Date()); // theo giờ máy, không theo UTC: trước 7 giờ sáng sẽ lùi về hôm qua
    const until = new Date(); until.setDate(until.getDate() + 14);
    const untilStr = hacLocalDay(until);
    const rosterList = (DB.shiftRoster || [])
      .filter(r => r.employeeCode === myCode && r.workDate >= today && r.workDate <= untilStr && r.status !== 'CANCELLED')
      .sort((a, b) => a.workDate.localeCompare(b.workDate));
    const rosterBody = document.getElementById('hacSelfRosterBody');
    document.getElementById('hacSelfRosterEmpty').classList.toggle('hidden', rosterList.length > 0);
    rosterBody.innerHTML = rosterList.map(r => {
      const tpl = (DB.shiftTemplates || []).find(t => t.id === r.shiftTemplateId);
      const hasPendingSwap = (DB.shiftSwapRequests || []).find(s => s.requesterRosterId === r.id && s.status === 'PENDING'), refused = (DB.shiftSwapRequests || []).filter(s => s.requesterRosterId === r.id && s.status === 'REJECTED' && s.rejectReason).sort((a, b) => b.id - a.id)[0];
      return `
      <tr class="border-b hover:bg-gray-50">
        <td class="p-2">${escapeHtml(r.workDate)}</td>
        <td class="p-2">${escapeHtml(tpl ? `${tpl.shiftCode} - ${tpl.shiftName}` : '—')}</td>
        <td class="p-2">${escapeHtml(tpl ? `${hacShiftTimes(tpl)}` : '—')}</td>
        <td class="p-2">${escapeHtml(r.storeCode || '')}</td>
        <td class="p-2">${HAC_ROSTER_STATUS_LABELS[r.status] || escapeHtml(r.status)}</td>
        <td class="p-2">${hasPendingSwap ? '<span class="text-gray-400 text-[11px]">Đang chờ duyệt đổi ca</span>' + hacInfoBlock(hasPendingSwap) + hacAnswerBtn('SWAP', hasPendingSwap) : `<button type="button" data-op="openHacSwapRequestModal" data-arg0="${r.id}" class="bg-teal-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-teal-700">🔄 Xin Đổi Ca</button>${refused ? `<div class="text-[11px] text-red-700">Lần trước bị từ chối: ${escapeHtml(refused.rejectReason)}</div>` : ''}`}</td>
      </tr>
    `; }).join('');
  }
  renderPaneBar('hrSelf');
}

// Form Đăng Ký Nghỉ: module-conghop-loainghi.js.
async function cancelHacLeaveRequest(id) {
  if (!confirm('Huỷ đơn nghỉ phép này?')) return;
  try {
    const result = await callRecordAction('leaveRequests', id, 'cancel', {});
    hacApplyLeaveRequestUpdate(result.item);
    renderHacSelfView();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

function openHacSwapRequestModal(rosterId) {
  const roster = (DB.shiftRoster || []).find(r => r.id === Number(rosterId));
  if (!roster) return;
  const tpl = (DB.shiftTemplates || []).find(t => t.id === roster.shiftTemplateId);
  document.getElementById('hacSwapRequestForm').reset();
  document.getElementById('hacSwapRosterId').value = rosterId;
  document.getElementById('hacSwapRosterInfo').textContent = `Ca ngày ${roster.workDate} — ${tpl ? `${tpl.shiftCode} (${hacShiftTimes(tpl)})` : ''} tại ${roster.storeCode}`;
  renderDynamicInputsForModule('HAC_SWAP_REQUEST', 'dynamicFieldsContainer_HAC_SWAP_REQUEST');
  document.getElementById('hacSwapRequestModal').classList.remove('hidden');
}
function closeHacSwapRequestModal() { document.getElementById('hacSwapRequestModal').classList.add('hidden'); }

async function submitHacSwapRequest(e) {
  e.preventDefault();
  const requesterRosterId = Number(document.getElementById('hacSwapRosterId').value);
  const targetEmployeeCode = document.getElementById('hacSwapTargetEmployeeCode').value.trim();
  if (!targetEmployeeCode) return alert('⛔ Vui lòng nhập Mã Nhân Viên nhận ca thay.');
  const reason = document.getElementById('hacSwapReason').value.trim();
  let customData;
  try {
    customData = await collectDynamicFieldsData('HAC_SWAP_REQUEST');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  try {
    const roster = (DB.shiftRoster || []).find(r => r.id === requesterRosterId);
    const result = await callCreateAction('shiftSwapRequests', { requesterRosterId, targetEmployeeCode, reason, customData });
    const newSwap = result.item;
    closeHacSwapRequestModal();
    alert(`✅ Đã gửi yêu cầu đổi ca, chờ Quản Lý Siêu Thị/HR duyệt.`);
    const swapApprovers = resolveHacSwapEmailRecipients(newSwap);
    if (swapApprovers.length) {
      notifyUsersByEmail('HR_SWAP', 'NOTIFY_APPROVAL_NEEDED', newSwap.id, swapApprovers,
        `[VPDT] Yêu cầu đổi ca của ${currentUser.name} cần bạn phê duyệt`,
        buildApprovalNeededEmailBody({
          ticketType: 'Đổi Ca', ticketNumber: String(newSwap.id),
          summary: `${currentUser.name} → ${targetEmployeeCode}${roster ? ` (ca ngày ${roster.workDate} tại ${roster.storeCode})` : ''}${reason ? ' — ' + reason : ''}`,
          creatorName: currentUser.name, creatorDept: currentUser.dept, createdAt: newSwap.createdAt,
          stepName: 'Duyệt đổi ca'
        }));
    }
    await initDatabase(currentUser);
    renderHacSelfView();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===================== "Duyệt Nghỉ Phép" =====================
// Mặc định chỉ hiện phiếu đang tới lượt mình; Nhân Sự tick ô "phiếu đang chờ quản lý" thì hiện thêm phiếu duyệt thay được.
const hacIsMyTurn = (r) => r.myAction === 'TURN' || (r.myAction === 'SUBSTITUTE' && document.getElementById('hacSubstitute').checked);
const hacApproveLabel = (r) => (r.myAction === 'SUBSTITUTE' ? '✅ Duyệt Thay' : '✅ Duyệt');
// Phiếu đang chờ ai, những bước nào đã duyệt.
function hacStepText(r, plain) {
  const a = r.approval || r.explain?.approval, lines = [];
  (a?.log || []).forEach(x => lines.push(`✅ ${escapeHtml(x.name)} đã duyệt${x.step ? ` bước ${x.step}` : ''}${x.hash ? `, 🔏 ký điện tử lúc ${escapeHtml(x.at)}` : ''}`));
  if (!a?.log?.length) lines.push(...eSignLines(r.explain || r));
  if (a?.runDays) lines.push(`📅 Cộng các đơn nghỉ liền nhau: ${hacNum(a.runDays)} ngày${a.long ? ', cần duyệt thêm' : ''}`);
  if (r.waitingFor && (r.explain ? r.explain.status : r.status) === 'PENDING') lines.push(`⏳ Chờ ${escapeHtml(r.waitingFor)}`);
  lines.push(...hacInfoLines(r.explain || r));
  if (!lines.length) return '';
  return plain ? lines.join('<br>') : `<div class="text-[11px] text-gray-600 mt-0.5">${lines.join('<br>')}</div>`;
}
// Yêu Cầu Bổ Sung (lib/infoRequest.js): người duyệt hỏi, nhân viên trả lời; dùng chung cho nghỉ, làm thêm, đổi ca, giải trình.
const hacInfoLive = (r) => r.status === 'PENDING' || (r.status === 'APPROVED' && 'breakMinutes' in r); // đơn làm thêm đã duyệt vẫn còn chờ Nhân Sự chốt
const hacInfoList = (r) => (Array.isArray(r?.infoRequests) ? r.infoRequests.filter(x => x?.name && x.comment) : []); // bỏ qua dòng hỏng
const hacInfoLines = (r) => hacInfoList(r).flatMap(x => [`📝 ${escapeHtml(x.name)} yêu cầu bổ sung: <b>${escapeHtml(x.comment)}</b>`, x.answeredAt ? `↪️ Đã bổ sung: ${escapeHtml(x.answer)}` : hacInfoLive(r) ? '⏳ Chờ nhân viên bổ sung' : '']).filter(Boolean);
const hacInfoOpen = (r) => { const last = hacInfoList(r).at(-1); return !!last && !last.answeredAt; };
const hacInfoBlock = (r) => { const lines = [...hacInfoLines(r), ...eSignLines(r)]; return lines.length ? `<div class="text-[11px] text-gray-600 mt-0.5 whitespace-normal">${lines.join('<br>')}</div>` : ''; };
const hacInfoBtn = (kind, id, r) => (hacInfoOpen(r) ? '' : hacOtBtn('askHacInfo', [kind, id], 'bg-amber-500 text-white hover:bg-amber-600', '📝 Yêu Cầu Bổ Sung'));
const hacAnswerBtn = (kind, r) => (hacInfoLive(r) && hacInfoOpen(r) ? hacOtBtn('answerHacInfo', [kind, r.id], 'bg-amber-500 text-white hover:bg-amber-600', '📝 Bổ Sung') : '');
const HAC_INFO = {
  LEAVE: { send: (id, action, body) => callRecordAction('leaveRequests', id, action, body), done: (d) => { hacApplyLeaveRequestUpdate(d.item); }, asked: () => document.getElementById('hacApproveLeaveBody') && renderHacApproveView(), answered: () => renderHacSelfView() },
  SWAP: { send: (id, action, body) => callRecordAction('shiftSwapRequests', id, action, body), done: (d) => { hacApplySwapUpdate(d.item); }, asked: () => document.getElementById('hacSwapBody') && renderHacRosterView(), answered: () => renderHacSelfView() },
  OT: { send: (id, action, body) => hacOtApi(`/${id}/${action}`, 'POST', body), done: () => {}, asked: () => (activeHrAttendanceView === 'APPROVE' ? loadHacOtPending() : loadHacOtSettle()), answered: () => loadHacOtSelf() },
  EXPLAIN: { send: (i, action, body) => { const r = hacPendingExplains[Number(i)]; return hacBoardApi('/request-info', 'POST', { employeeCode: r.employeeCode, workDate: r.workDate, sentAt: r.explain.sentAt, ...body }); }, done: () => {}, asked: () => loadHacPendingExplains() }
};
async function askHacInfo(kind, id) {
  const comment = (prompt('Cần nhân viên bổ sung gì?') || '').trim(), k = HAC_INFO[kind];
  if (!comment) return;
  try { k.done(await k.send(id, 'request-info', { comment })); showApprovalToast('📝 Đã gửi yêu cầu bổ sung.'); } catch (err) { alert('⛔ ' + err.message); }
  await k.asked();
  if (typeof refreshApprovalSurfaces === 'function') refreshApprovalSurfaces(); // bấm từ hộp Phê Duyệt chung
}
async function answerHacInfo(kind, id) {
  const answer = (prompt('Nội dung bổ sung:') || '').trim(), k = HAC_INFO[kind];
  if (!answer) return;
  try { k.done(await k.send(id, 'supplement', { answer })); showApprovalToast('✅ Đã gửi bổ sung cho người duyệt.'); } catch (err) { alert('⛔ ' + err.message); }
  await k.answered();
}
function onHacSubstituteChange() { renderHacApproveView(); renderHacPendingExplains(); renderHacOtPending(); }
function renderHacApproveView() {
  const myCode = DB.myEmployeeCode;
  const kwInputEl = document.getElementById('hacApproveFilterKeyword');
  const kw = (kwInputEl?.value || '').trim();
  let list = sortByCreatedAtDesc((DB.leaveRequests || []).filter(r => r.status === 'PENDING' && hacIsMyTurn(r) && r.employeeCode !== myCode));
  const total = list.length, hit = (r) => { const f = [r.employeeCode, r.employeeName, r.employeeDept, r.reason, ...customDataSearchValues(r.customData)]; return matchesAnyKeyword(f, kwInputEl?._multiKeywords, kw) || (!kwInputEl?._multiKeywords?.length && matchesKeywordFields(f.map(listFindNorm), listFindNorm(kw))); };
  list = listFindFilter('hacLeave', list, { draw: renderHacApproveView, noSearch: true, unit: 'đơn', dept: (r) => r.employeeDept, id: (r) => r.id, also: kw ? hit : null }); listFindSync('hacLeave');
  const body = document.getElementById('hacApproveLeaveBody'), emptyEl = document.getElementById('hacApproveLeaveEmpty');
  emptyEl.classList.toggle('hidden', list.length > 0); emptyEl.textContent = total ? 'Không có đơn nào khớp với nội dung đang tìm.' : 'Không có đơn nào đang chờ bạn duyệt.';
  body.innerHTML = list.map(r => `
    <tr class="border-b hover:bg-gray-50">
      ${hacPickCell('LEAVE', r)}
      <td class="p-2"><b class="font-mono">${escapeHtml(r.employeeCode)}</b> ${escapeHtml(r.employeeName || '')}<br><span class="text-gray-600">${escapeHtml(r.employeeDept || '')}</span></td>
      <td class="p-2">${escapeHtml(hacLeaveName(r))}${r.sameTypeDays ? `<br><span class="text-red-700 font-semibold">⚠️ Trong năm đã đăng ký ${hacNum(r.sameTypeDays)} ngày loại này</span>` : ''}${hacFromExplain(r)}${hacLeaveFiles(r)}</td>
      <td class="p-2">${escapeHtml(formatDateVN(r.fromDate))}</td>
      <td class="p-2">${escapeHtml(formatDateVN(r.toDate))}</td>
      <td class="p-2">${hacLeaveAmount(r)}</td>
      <td class="p-2 text-gray-600">${escapeHtml(r.reason || '')}</td>
      <td class="p-2">${hacStepText(r, true)}</td>
      <td class="p-2 space-x-1 whitespace-nowrap">
        <button type="button" data-op="approveHacLeaveRequest" data-arg0="${r.id}" class="bg-teal-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-teal-700">${hacApproveLabel(r)}</button>
        ${hacInfoBtn('LEAVE', r.id, r)}
        ${hacLeavePrintBtn(r)}
        <button type="button" data-op="rejectHacLeaveRequest" data-arg0="${r.id}" class="bg-red-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-red-700">Từ Chối</button>
      </td>
    </tr>
  `).join('');
  drawHacPickAll('LEAVE');
  moduleRefreshLastUpdatedLabel('hacLeaveLastUpdated', 'attendance');
  renderPaneBar('hrApprove');
}

// ===== Duyệt nhiều đơn một lần (v33.74): đơn nghỉ và đơn làm thêm =====
// Chỉ chọn được đơn đang tới lượt mình; duyệt thay, từ chối, yêu cầu bổ sung vẫn làm từng đơn. seen/stamp: máy chủ bỏ qua đơn đã đổi từ lúc mình xem.
const HAC_PICK_MAX = 50;
const HAC_PICK = {
  LEAVE: { ids: new Set(), body: 'hacApproveLeaveBody', name: 'đơn nghỉ', rows: () => (DB.leaveRequests || []).filter(r => r.status === 'PENDING' && r.employeeCode !== DB.myEmployeeCode), draw: () => renderHacApproveView(), url: '/api/records/leaveRequests/approve-bulk', seen: (r) => String(r.updatedAt || r.createdAt || ''), who: (r) => r.employeeName || r.employeeCode,
    line: (r) => [`${formatDateVN(r.fromDate)}${r.toDate !== r.fromDate ? ` đến ${formatDateVN(r.toDate)}` : ''}`, `${escapeHtml(hacLeaveName(r))}: ${hacLeaveAmount(r)}`], reload: async () => { await initDatabase(currentUser); renderHacApproveView(); } },
  OT: { ids: new Set(), body: 'hacOtPendingBody', name: 'đơn làm thêm', rows: () => hacOtPending || [], draw: () => renderHacOtPending(), url: '/api/overtime/approve-bulk', seen: (r) => r.stamp || '', who: (r) => r.name,
    line: (r) => [`${formatDateVN(r.workDate)}, ${hacOtRange(r)}`, `${hacNum(r.planned.hours)} giờ${r.limit.overMonth || r.limit.overYear ? ' <b class="text-red-700">⚠️ Vượt giờ tối đa</b>' : ''}`], reload: () => loadHacOtPending() }
};
const hacCanPick = (r) => r.myAction === 'TURN' && !hacInfoOpen(r); // đang chờ nhân viên bổ sung thì không duyệt gộp
function hacPicked(kind) { const k = HAC_PICK[kind], ok = k.rows().filter(r => hacCanPick(r) && k.ids.has(r.id)); k.ids = new Set(ok.map(r => r.id)); return ok; }
const hacPickCell = (kind, r) => `<td class="p-2">${hacCanPick(r) ? `<input type="checkbox" class="w-4 h-4" ${HAC_PICK[kind].ids.has(r.id) ? 'checked' : ''} data-op-change="toggleHacPick" data-arg0="${kind}" data-arg1="${r.id}" aria-label="Chọn đơn của ${escapeHtml(HAC_PICK[kind].who(r))}">` : ''}</td>`;
const hacPickShown = (kind) => [...document.querySelectorAll(`#${HAC_PICK[kind].body} input[data-op-change=toggleHacPick]`)].map(x => Number(x.dataset.arg1));
function drawHacPickAll(kind) { const all = document.getElementById(`hacPickAll${kind}`), ids = hacPickShown(kind); all.disabled = !ids.length; all.checked = !!ids.length && ids.every(id => HAC_PICK[kind].ids.has(id)); drawHacPickBar(kind); }
function drawHacPickBar(kind) {
  const box = document.getElementById(`hacPickBar${kind}`), k = HAC_PICK[kind], n = hacPicked(kind).length, all = k.rows().filter(hacCanPick).length, shown = new Set(hacPickShown(kind)), hidden = [...k.ids].filter(id => !shown.has(id)).length;
  box.classList.toggle('hidden', !all);
  box.innerHTML = `<span role="status">${n ? `Đã chọn <b>${n}/${all}</b> ${k.name}.${hidden ? ` <b class="text-amber-800">${hidden} đơn không hiện theo bộ lọc.</b>` : ''}` : `Tick chọn các đơn rồi duyệt một lần, tối đa ${HAC_PICK_MAX} đơn.`}</span><span class="flex flex-wrap gap-2">${n ? `<button type="button" data-op="clearHacPick" data-arg0="${kind}" class="border bg-white px-3 py-1.5 rounded font-bold hover:bg-gray-50">Bỏ Chọn Hết</button><button type="button" data-op="approveHacPicked" data-arg0="${kind}" class="bg-teal-600 text-white px-3 py-1.5 rounded font-bold hover:bg-teal-700">✅ Duyệt ${n} Đơn Đã Chọn</button>` : ''}</span>`;
}
function toggleHacPick(kind, id) { const ids = HAC_PICK[kind].ids, n = Number(id); if (ids.has(n)) ids.delete(n); else if (ids.size >= HAC_PICK_MAX) alert(`Mỗi lần duyệt tối đa ${HAC_PICK_MAX} đơn.`); else ids.add(n); HAC_PICK[kind].draw(); }
function toggleHacPickAll(kind, el) {
  const on = el.checked, shown = hacPickShown(kind), ids = HAC_PICK[kind].ids; shown.forEach(id => { if (!on) ids.delete(id); else if (ids.size < HAC_PICK_MAX) ids.add(id); });
  if (on && shown.some(id => !ids.has(id))) alert(`Mỗi lần duyệt tối đa ${HAC_PICK_MAX} đơn, đã chọn ${HAC_PICK_MAX} đơn đầu.`); HAC_PICK[kind].draw();
}
function clearHacPick(kind) { HAC_PICK[kind].ids = new Set(); HAC_PICK[kind].draw(); }
function approveHacPicked(kind) {
  const k = HAC_PICK[kind], list = hacPicked(kind).map(r => ({ id: r.id, seen: k.seen(r), who: k.who(r), line: k.line(r) })); if (!list.length) return;
  showConfirmModal({
    title: `Duyệt ${list.length} ${k.name === 'đơn nghỉ' ? 'Đơn Nghỉ' : 'Đơn Làm Thêm'}`, confirmLabel: `Duyệt ${list.length} Đơn`,
    bodyHTML: `<div class="text-left text-sm space-y-2"><div class="max-h-72 overflow-y-auto"><table class="w-full text-xs"><tbody>${list.map(x => `<tr class="border-b"><td class="p-1.5 font-bold">${escapeHtml(x.who)}</td><td class="p-1.5">${x.line[0]}</td><td class="p-1.5">${x.line[1]}</td></tr>`).join('')}</tbody></table></div><p class="text-gray-700">${kind === 'LEAVE' ? 'Số ngày nghỉ lấy theo hệ thống tính sẵn. Đơn nào cần đổi ngày tính nghỉ thì mở riêng đơn đó. ' : ''}Từ chối hoặc yêu cầu bổ sung thì làm ở từng đơn.</p></div>`,
    onConfirm: async () => {
      if (!(await approvalAuthReady())) return; const user = currentUser; showApprovalToast(`⏳ Đang duyệt ${list.length} đơn...`);
      try {
        const res = await fetch(k.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: list.map(({ id, seen }) => ({ id, seen })) }) }); if (res.status === 401) return handleSessionExpired();
        const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || `Lỗi máy chủ (HTTP ${res.status})`); if (currentUser !== user) return;
        const ok = d.items.filter(x => !x.error), bad = d.items.filter(x => x.error), nameOf = new Map(list.map(x => [x.id, x.who])); ok.forEach(x => k.ids.delete(x.id));
        if (kind === 'LEAVE') emailHacLeaveBulk(ok.filter(x => x.nextStep).map(x => x.item));
        await k.reload(); showApprovalToast(`✅ Đã duyệt ${ok.length} đơn.`); if (bad.length) alert(`⛔ ${bad.length} đơn chưa duyệt được:\n${bad.map(x => `- ${nameOf.get(x.id)}: ${x.error}`).join('\n')}`);
      } catch (err) { alert('⛔ ' + err.message); k.reload(); }
    }
  });
}
// Email cho người duyệt bước sau: mỗi nhóm người nhận một thư liệt kê các đơn, không gửi từng đơn một.
function emailHacLeaveBulk(items) {
  const groups = new Map(); for (const it of items) { const to = resolveHacLeaveEmailRecipients(it); if (!to.length) continue; const key = [...to].sort().join(); if (!groups.has(key)) groups.set(key, { to, items: [] }); groups.get(key).items.push(it); }
  for (const { to, items: l } of groups.values()) {
    if (l.length === 1) { emailHacLeaveApprovers(l[0], { name: l[0].employeeName || l[0].employeeCode, dept: l[0].employeeDept }, l[0].waitingHr ? 'Nhân Sự duyệt' : `Bước ${l[0].waitingStep}`); continue; }
    const names = l.map(x => `${x.employeeName || x.employeeCode} (${formatDateVN(x.fromDate)}${x.toDate !== x.fromDate ? ` – ${formatDateVN(x.toDate)}` : ''})`);
    notifyUsersByEmail('HR_LEAVE', 'NOTIFY_APPROVAL_NEEDED', l[0].id, to, `[VPDT] ${l.length} đơn nghỉ phép cần bạn phê duyệt`, buildApprovalNeededEmailBody({ ticketType: 'Nghỉ Phép', ticketNumber: l.map(x => x.id).join(', '), summary: names.join('; '), creatorName: `${l.length} nhân viên`, creatorDept: [...new Set(l.map(x => x.employeeDept).filter(Boolean))].join(', '), createdAt: l[0].createdAt, stepName: l[0].waitingHr ? 'Nhân Sự duyệt' : `Bước ${l[0].waitingStep}` }));
  }
}

// Nút "🔄 Làm Mới" riêng cho màn "Duyệt Nghỉ Phép" (11/2026) — dùng chung
// refreshModuleScreen()/moduleRefreshLastUpdatedLabel() (core.js, ĐÃ TEST) với lazyGroup 'attendance' (xem
// LAZY_DATA_GROUPS.attendance, routes/data.js — leaveRequests thuộc nhóm này). CHỈ vẽ lại đúng màn này.
async function refreshHacApproveView() {
  await refreshModuleScreen(document.getElementById('hacLeaveRefreshBtn'), renderHacApproveView, { lazyGroup: 'attendance' });
  moduleRefreshLastUpdatedLabel('hacLeaveLastUpdated', 'attendance');
}

function resetHacApproveFilters() {
  document.getElementById('hacApproveFilterKeyword').value = ''; resetListFind('hacLeave');
  renderHacApproveView();
}

function hacApplyLeaveRequestUpdate(item) {
  DB.leaveRequests = DB.leaveRequests || [];
  const idx = DB.leaveRequests.findIndex(r => r.id === item.id);
  if (idx >= 0) DB.leaveRequests[idx] = item; else DB.leaveRequests.unshift(item);
}

// Nhân Sự duyệt bước cuối: xem và chọn lại ngày nào tính nghỉ (v33.16).
const HAC_REVIEW_TYPES = ['ANNUAL', 'COMP', 'UNPAID'];
let hacReviewDays = null;
async function loadHacReviewDays(r) {
  if (!currentUser?.perms?.hrAttendanceManage || (r.unit || 'DAY') !== 'DAY' || !HAC_REVIEW_TYPES.includes(r.leaveType)) return null;
  const res = await fetch(`/api/records/leaveRequests/${r.id}/days`); if (res.status === 401) { handleSessionExpired(); return null; }
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Không tải được các ngày nghỉ');
  return d.canReview ? d.days : null;
}
const hacReviewHTML = (days) => `<div class="mt-3 border rounded p-2 text-left"><b>Ngày nào tính nghỉ</b> <span class="text-gray-600">Hệ thống tick sẵn, bạn đổi được trước khi duyệt</span>
  <div class="max-h-60 overflow-y-auto mt-1">${days.map(d => `<label class="flex items-center gap-2 py-1 border-b"><input type="checkbox" class="hacRvDay" value="${d.day}" data-op-change="drawHacReviewSum" ${d.on ? 'checked' : ''} ${d.holiday ? 'disabled' : ''}><span class="w-40">${hacDayLabel(d.day)}</span><span class="text-gray-600">${d.holiday ? 'Ngày lễ, không tính' : `${d.shift ? escapeHtml(d.shift) : 'Không có ca'}${d.credit !== 1 ? `, ${hacNum(d.credit)} công` : ''}`}</span></label>`).join('')}</div>
  <p id="hacRvSum" class="font-bold mt-2"></p><input type="text" id="hacRvReason" maxlength="300" placeholder="Lý do đổi (bắt buộc khi khác đề xuất)" aria-label="Lý do đổi ngày tính nghỉ" class="hidden w-full border p-1.5 rounded mt-1"></div>`;
const hacReviewPicked = () => [...document.querySelectorAll('.hacRvDay:checked')].map(el => el.value);
function drawHacReviewSum() {
  if (!hacReviewDays) return; const on = new Set(hacReviewPicked()), sum = hacReviewDays.filter(d => on.has(d.day)).reduce((s, d) => s + d.credit, 0), old = hacReviewDays.filter(d => d.on).reduce((s, d) => s + d.credit, 0), changed = hacReviewDays.some(d => d.on !== on.has(d.day));
  document.getElementById('hacRvSum').textContent = `Tính nghỉ ${hacNum(sum)} ngày${changed ? ` (hệ thống đề xuất ${hacNum(old)} ngày)` : ''}`; document.getElementById('hacRvReason').classList.toggle('hidden', !changed);
}
async function approveHacLeaveRequest(id, keep = null) {
  const r = (DB.leaveRequests || []).find(x => x.id === id);
  if (!r) return;
  try { hacReviewDays = await loadHacReviewDays(r); } catch (err) { return alert('⛔ ' + err.message); }
  showConfirmModal({
    title: 'Xác Nhận Phê Duyệt',
    bodyHTML: `${r.myAction === 'SUBSTITUTE' ? `Đơn này đang chờ <b>${escapeHtml(r.waitingFor)}</b>. Bạn đang duyệt thay bước này.<br>` : ''}Bạn có chắc chắn muốn <b>duyệt</b> đơn nghỉ phép của <b>${escapeHtml(`${r.employeeCode} ${r.employeeName || ''}`.trim())}</b> (${escapeHtml(formatDateVN(r.fromDate))} → ${escapeHtml(formatDateVN(r.toDate))}) không?${hacReviewDays ? hacReviewHTML(hacReviewDays) : ''}`,
    confirmLabel: 'Duyệt',
    onConfirm: () => {
      if (!hacReviewDays) return approveHacLeaveRequestConfirmed(id);
      const days = hacReviewPicked(), dayReason = document.getElementById('hacRvReason').value.trim(), changed = hacReviewDays.some(d => d.on !== days.includes(d.day));
      const bad = !days.length ? 'Phải chọn ít nhất một ngày tính nghỉ. Không ngày nào thì hãy Từ Chối đơn.' : changed && !dayReason ? 'Vui lòng nhập lý do đổi ngày tính nghỉ.' : '';
      if (bad) { alert('⛔ ' + bad); return approveHacLeaveRequest(id, days); } // mở lại, giữ các ngày vừa chọn
      return approveHacLeaveRequestConfirmed(id, { days, dayReason });
    }
  });
  if (keep && hacReviewDays) document.querySelectorAll('.hacRvDay').forEach(el => { el.checked = keep.includes(el.value); });
  drawHacReviewSum();
}
async function approveHacLeaveRequestConfirmed(id, body = {}) {
  if (!(await approvalAuthReady())) return;
  try {
    const result = await callRecordAction('leaveRequests', id, 'approve', body);
    hacApplyLeaveRequestUpdate(result.item);
    if (result.nextStep) emailHacLeaveApprovers(result.item, { name: result.item.employeeName || result.item.employeeCode, dept: result.item.employeeDept }, result.item.waitingHr ? 'Nhân Sự duyệt' : `Bước ${result.item.waitingStep}`);
    await initDatabase(currentUser);
    renderHacApproveView();
    showApprovalToast(result.nextStep ? `✅ Đã duyệt, đơn chuyển cho ${result.item.waitingFor}.` : '✅ Đã duyệt đơn nghỉ phép.');
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}
async function rejectHacLeaveRequest(id) {
  const reason = (prompt('Lý do từ chối:') || '').trim();
  if (!reason) return;
  try {
    const result = await callRecordAction('leaveRequests', id, 'reject', { reason });
    hacApplyLeaveRequestUpdate(result.item);
    renderHacApproveView();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===================== "Phân Ca Siêu Thị" =====================
const hacSwapWho = (code, name) => `${name ? `<b>${escapeHtml(name)}</b><br>` : ''}<span class="text-gray-600">${escapeHtml(code)}</span>`;
function renderHacRosterView() {
  const showManage = canViewHacRosterGrid(currentUser);
  const showSwap = canApproveHacSwap(currentUser) || !!currentUser?.perms?.admin; // Quản Trị xem được, không có nút duyệt nếu không phải người duyệt
  document.getElementById('hacRosterManageWrap').classList.toggle('hidden', !showManage);
  document.getElementById('hacSwapApproveWrap').classList.toggle('hidden', !showSwap);

  if (showManage) initHacRosterGrid();

  if (showSwap) {
    const list = (DB.shiftSwapRequests || []).filter(s => s.status === 'PENDING' && (s.canDecide !== false || currentUser?.perms?.admin));
    const body = document.getElementById('hacSwapBody');
    document.getElementById('hacSwapEmpty').classList.toggle('hidden', list.length > 0);
    body.innerHTML = list.map(s => {
      const roster = s.rosterInfo || (DB.shiftRoster || []).find(r => r.id === s.requesterRosterId);
      const tpl = roster ? (DB.shiftTemplates || []).find(t => t.id === roster.shiftTemplateId) : null;
      return `
      <tr class="border-b hover:bg-gray-50">
        <td class="p-2">${hacSwapWho(s.requesterEmployeeCode, s.requesterName || s.creatorName)}</td>
        <td class="p-2">${roster ? escapeHtml(`${formatDateVN(roster.workDate)} — ${tpl ? tpl.shiftCode : ''} (${roster.storeCode})`) : '(đã bị xoá)'}</td>
        <td class="p-2">${hacSwapWho(s.targetEmployeeCode, s.targetName)}</td>
        <td class="p-2 text-gray-600">${escapeHtml(s.reason || '')}${hacInfoBlock(s)}</td>
        <td class="p-2 space-x-1">
          ${s.canDecide === false ? '<span class="text-gray-600">Chờ quản lý hoặc Nhân Sự duyệt</span>' : `<button type="button" data-op="approveHacSwapRequest" data-arg0="${s.id}" class="bg-teal-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-teal-700">✅ Duyệt</button>
          ${hacInfoBtn('SWAP', s.id, s)}
          <button type="button" data-op="rejectHacSwapRequest" data-arg0="${s.id}" class="bg-red-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-red-700">Từ Chối</button>`}
        </td>
      </tr>
    `; }).join('');
  }
  renderPaneBar('hrRoster');
  moduleRefreshLastUpdatedLabel('hacRosterLastUpdated', 'attendance');
}

// Nút "🔄 Làm Mới" riêng cho màn "Phân Ca/Đổi Ca Chờ Duyệt" (11/2026) — cùng cơ chế như trên, lazyGroup
// 'attendance' (shiftRoster/shiftSwapRequests đều thuộc nhóm này).
async function refreshHacRosterView() {
  await refreshModuleScreen(document.getElementById('hacRosterRefreshBtn'), renderHacRosterView, { lazyGroup: 'attendance' });
  moduleRefreshLastUpdatedLabel('hacRosterLastUpdated', 'attendance');
}

function hacApplyRosterUpdate(item) {
  DB.shiftRoster = DB.shiftRoster || [];
  const idx = DB.shiftRoster.findIndex(r => r.id === item.id);
  if (idx >= 0) DB.shiftRoster[idx] = item; else DB.shiftRoster.unshift(item);
}
function hacApplySwapUpdate(item) {
  DB.shiftSwapRequests = DB.shiftSwapRequests || [];
  const idx = DB.shiftSwapRequests.findIndex(s => s.id === item.id);
  if (idx >= 0) DB.shiftSwapRequests[idx] = item; else DB.shiftSwapRequests.unshift(item);
}

// ---- Lịch phân ca của một siêu thị: bảng nhân viên × ngày, lấy từ /api/shift-roster ----
let hacRosterGridSeq = 0; // chỉ vẽ kết quả của lượt tải mới nhất
let hacRosterImport = null; // { importId, store, changes, ..., saving, done }
const hacRosterCompanyWide = () => isHacRosterCompanyWide(currentUser);
function initHacRosterGrid() {
  const from = document.getElementById('hacRosterFrom'), to = document.getElementById('hacRosterTo');
  if (!from.value || !to.value) {
    const now = new Date();
    from.value = hacLocalDay(new Date(now.getFullYear(), now.getMonth(), 1));
    to.value = hacLocalDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  }
  const sel = document.getElementById('hacRosterStoreFilter'), wide = hacRosterCompanyWide();
  document.getElementById('hacRosterStoreWrap').classList.toggle('hidden', !wide);
  if (wide) {
    const keep = sel.value;
    sel.innerHTML = '<option value="">-- Chọn siêu thị --</option>' + (DB.stores || []).map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    sel.value = (DB.stores || []).includes(keep) ? keep : '';
  }
  document.getElementById('btnHacRosterNew').classList.toggle('hidden', !canManageHacRoster(currentUser));
  if (hacAutoOpen) return; // đang mở Tự Động Phân Ca: không vẽ lại bảng lịch đè lên bản nháp đang sửa
  document.getElementById('hacRosterImportBtns').classList.toggle('hidden', !canImportHacRoster(currentUser));
  loadHacRosterGrid();
}
function hacRosterQuery() {
  return new URLSearchParams({ store: hacRosterCompanyWide() ? document.getElementById('hacRosterStoreFilter').value : '', from: document.getElementById('hacRosterFrom').value, to: document.getElementById('hacRosterTo').value });
}
// cell(mã, ngày) → { html, cls } hoặc null.
function hacRosterTableHTML(employees, days, cell) {
  const weekday = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const dow = (d) => new Date(`${d}T00:00:00`).getDay();
  return `<table class="text-xs border-collapse"><thead><tr class="bg-gray-100">
      <th class="sticky left-0 top-0 z-20 bg-gray-100 border p-1.5 text-left whitespace-nowrap">Nhân Viên</th>
      ${days.map(d => `<th class="sticky top-0 z-10 border p-1.5 text-center ${[0, 6].includes(dow(d)) ? 'bg-amber-100' : 'bg-gray-100'}">${weekday[dow(d)]}<br>${d.slice(8)}/${d.slice(5, 7)}</th>`).join('')}</tr></thead>
    <tbody>${employees.map(e => `<tr><td class="sticky left-0 bg-white border p-1.5 whitespace-nowrap"><b>${escapeHtml(e.name || e.code)}</b> <span class="text-gray-600 font-mono">${escapeHtml(e.code)}</span>${e.other ? ' <span class="text-amber-700">(đã chuyển/nghỉ)</span>' : ''}</td>
      ${days.map(d => { const c = cell(e.code, d); return `<td class="border p-1 text-center whitespace-nowrap ${c?.cls || ''}">${c?.html || ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`;
}
const hacShiftById = (id) => (DB.shiftTemplates || []).find(t => t.id === id);
const hacShiftCode = (id) => (id == null ? 'OFF' : hacShiftById(id)?.shiftCode || '?');
let hacRosterGridDraw = null; // vẽ lại lưới từ số liệu đã tải, khi gõ tìm
async function loadHacRosterGrid() {
  const box = document.getElementById('hacRosterGrid'), q = hacRosterQuery(), seq = ++hacRosterGridSeq;
  const say = (text) => { hacRosterGridDraw = null; listFindHide('hacRoster'); box.innerHTML = `<p class="text-center text-gray-600 text-xs py-4">${escapeHtml(text)}</p>`; };
  if (hacRosterCompanyWide() && !q.get('store')) return say('Chọn siêu thị để xem lịch phân ca.');
  if (!q.get('from') || !q.get('to')) return say('Chọn Từ Ngày và Đến Ngày.');
  if (!box.innerHTML) say('⏳ Đang tải...');
  try {
    const res = await fetch(`/api/shift-roster/grid?${q}`);
    if (res.status === 401) return handleSessionExpired();
    const data = await res.json().catch(() => ({}));
    if (seq !== hacRosterGridSeq) return;
    if (!res.ok) return say(`⛔ ${data.error || 'Không tải được lịch phân ca'}`);
    if (!data.employees.length) return say('Siêu thị này chưa có nhân viên làm theo ca.');
    const byKey = new Map(data.roster.map(r => [`${r.employeeCode}|${r.workDate}`, r])), canCancel = canManageHacRoster(currentUser);
    const weekOf = (d) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return hacLocalDay(x); }, weeks = new Set(data.roster.map(r => `${r.employeeCode}|${weekOf(r.workDate)}`));
    hacRosterGridDraw = () => { const people = listFindFilter('hacRoster', data.employees, { text: (e) => `${e.name} ${e.code}`, id: (e) => e.code, draw: () => hacRosterGridDraw?.() }); listFindSync('hacRoster'); box.innerHTML = people.length ? table(people) : `<p class="text-center text-gray-600 text-xs py-4">${HAC_NO_MATCH}</p>`; };
    const table = (people) => hacRosterTableHTML(people, data.days, (code, day) => {
      const r = byKey.get(`${code}|${day}`);
      const leave = data.leaves?.[code]?.[day], half = data.partial?.[code]?.[day];
      if (!r) {
        if (leave) return { html: `<span title="${escapeHtml(leave.label)}" class="font-bold">${escapeHtml(leave.s)}</span>`, cls: HAC_LEAVE_CLS };
        return weeks.has(`${code}|${weekOf(day)}`) ? { html: '<span title="Nghỉ tuần theo lịch">OFF</span>', cls: HAC_OFF_CLS } : null; // tuần chưa có ca nào là chưa xếp lịch, để trống
      }
      const t = hacShiftById(r.shiftTemplateId), title = `${t ? `${t.shiftName} (${hacShiftTimes(t)})` : 'Mẫu ca đã xoá'}${r.status === 'SWAPPED' ? ', đã đổi ca' : ''}${r.otherStore ? `, ở ${r.otherStore}` : ''}${half ? `, có đơn: ${half}` : ''}`;
      const text = `${escapeHtml(hacShiftCode(r.shiftTemplateId))}${r.status === 'SWAPPED' ? ' 🔁' : ''}${r.otherStore ? ' 📍' : ''}${half ? ' ½' : ''}`;
      return { html: canCancel && (!r.otherStore || hacRosterCompanyWide()) ? `<button type="button" data-op="cancelHacRoster" data-arg0="${r.id}" title="${escapeHtml(title)}. Bấm để huỷ ca" class="font-bold text-teal-800 hover:underline px-1">${text}</button>` : `<span class="font-bold text-teal-800" title="${escapeHtml(title)}">${text}</span>` };
    }) + hacRosterLegendHTML(RosterCore.templatesForStore(DB.shiftTemplates, data.store));
    hacRosterGridDraw();
  } catch (e) { if (seq === hacRosterGridSeq) say(`⛔ Không thể kết nối tới máy chủ: ${e.message}`); }
}

// ---- Up lịch bằng Excel: tải mẫu → sửa ngoài Excel → chọn file → xem trước → xác nhận mới ghi ----
const setHacRosterStatus = (text) => { document.getElementById('hacRosterImportStatus').textContent = text; };
function downloadHacRosterTemplate() { return downloadHacRosterFile('template', 'MauLichPhanCa'); }
function exportHacRoster() { return downloadHacRosterFile('export', 'LichPhanCa'); }
function downloadHacRosterFile(route, name) {
  const q = hacRosterQuery();
  if (hacRosterCompanyWide() && !q.get('store')) return alert('⛔ Vui lòng chọn siêu thị trước.');
  if (!q.get('from') || !q.get('to')) return alert('⛔ Vui lòng chọn Từ Ngày và Đến Ngày.');
  return downloadFileFromServerGet(`/api/shift-roster/${route}?${q}`, `${name}_${q.get('from')}_${q.get('to')}.xlsx`);
}
function pickHacRosterFile() {
  if (hacRosterCompanyWide() && !hacRosterQuery().get('store')) return alert('⛔ Vui lòng chọn siêu thị trước.');
  document.getElementById('hacRosterFile').click();
}
async function onHacRosterFileChange(event) {
  const file = event.target.files[0];
  event.target.value = ''; // cho phép chọn lại đúng file đó
  if (!file || hacRosterImport?.saving) return;
  hacRosterImport = null;
  renderHacRosterPreview();
  setHacRosterStatus('⏳ Đang đọc file...');
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch(`/api/shift-roster/parse?${hacRosterQuery()}`, { method: 'POST', body: formData });
    if (res.status === 401) return handleSessionExpired();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setHacRosterStatus(`⛔ ${data.error || 'Không đọc được file'}`);
    hacRosterImport = { ...data, importId: `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`, done: 0 };
    setHacRosterStatus('');
    renderHacRosterPreview();
  } catch (e) { setHacRosterStatus(`⛔ Không thể kết nối tới máy chủ: ${e.message}`); }
}
function renderHacRosterPreview() {
  const box = document.getElementById('hacRosterPreview'), st = hacRosterImport;
  box.classList.toggle('hidden', !st);
  if (!st) { box.innerHTML = ''; return; }
  const count = (fn) => st.changes.filter(fn).length;
  const added = count(c => c.before === null), off = count(c => c.shiftTemplateId === null), edited = st.changes.length - added - off;
  const list = (title, cls, rows) => (rows.length ? `<details class="border rounded p-2 ${cls}" ${rows.length <= 20 ? 'open' : ''}><summary class="font-bold cursor-pointer">${title}</summary>
      <ul class="list-disc pl-4 max-h-40 overflow-y-auto">${rows.slice(0, 300).map(t => `<li>${escapeHtml(t)}</li>`).join('')}${rows.length > 300 ? `<li>... và ${rows.length - 300} dòng nữa</li>` : ''}</ul></details>` : '');
  const skippedText = (st.skipped || []).map(c => `${c.employeeCode}, ${formatDateVN(c.workDate)}: ${c.reason}`);
  const byKey = new Map(st.changes.map(c => [`${c.employeeCode}|${c.workDate}`, c]));
  const employees = st.employees.filter(e => st.changes.some(c => c.employeeCode === e.code)), days = [...new Set(st.changes.map(c => c.workDate))].sort();
  const grid = employees.length * days.length > 8000 ? '<p class="text-gray-700">Lịch quá dài để hiện bảng xem trước, vui lòng xem số lượng ở trên.</p>'
    : `<div class="overflow-auto max-h-[50vh] bg-white">${hacRosterTableHTML(employees, days, (code, day) => {
      const c = byKey.get(`${code}|${day}`);
      if (!c) return null;
      const to = escapeHtml(hacShiftCode(c.shiftTemplateId));
      return c.before === null ? { html: `<b>${to}</b>`, cls: 'bg-green-100' } : { html: `<s class="text-gray-600">${escapeHtml(hacShiftCode(c.before))}</s> <b>${to}</b>`, cls: c.shiftTemplateId === null ? 'bg-red-100' : 'bg-amber-100' };
    })}</div>`;
  box.innerHTML = `<p class="font-bold text-sm">📄 ${escapeHtml(st.fileName)}, ${escapeHtml(st.store)}, ${formatDateVN(st.days[0])} đến ${formatDateVN(st.days.at(-1))}</p>
    <p><span class="bg-green-100 px-1.5 py-0.5 rounded">Phân mới <b>${added}</b></span> <span class="bg-amber-100 px-1.5 py-0.5 rounded">Đổi ca <b>${edited}</b></span>
      <span class="bg-red-100 px-1.5 py-0.5 rounded">Bỏ ca <b>${off}</b></span> <span class="bg-gray-100 px-1.5 py-0.5 rounded">Không đổi <b>${st.same}</b></span></p>
    ${off ? `<p class="text-red-700 font-bold">⚠️ ${off} ca đang có trên phần mềm sẽ bị bỏ vì file ghi OFF. Kiểm tra các ô màu đỏ trước khi xác nhận.</p>` : ''}
    ${st.keptBlank ? `<p class="text-amber-800">⚠️ ${st.keptBlank} ô để trống đang có ca trên phần mềm: giữ nguyên ca cũ. Muốn bỏ ca thì ghi OFF vào ô đó.</p>` : ''}
    ${list(`⛔ ${st.errors.length} lỗi, các ô này không được ghi`, 'border-red-300 bg-red-50 text-red-800', st.errors.map(e => `Dòng ${e.row}: ${e.message}`))}
    ${list(`⚠️ ${skippedText.length} ô bỏ qua`, 'border-amber-300 bg-amber-50 text-amber-900', skippedText)}
    ${st.changes.length ? grid : '<p>Không có ô nào cần thay đổi.</p>'}
    <div class="flex gap-2">
      ${st.changes.length ? `<button type="button" data-op="confirmHacRosterImport" ${st.saving ? 'disabled' : ''} class="bg-teal-600 text-white px-4 py-1.5 rounded font-bold hover:bg-teal-700 disabled:opacity-50">${st.saving ? `⏳ Đang ghi ${st.done}/${st.changes.length}...` : `✅ Xác Nhận Ghi ${st.changes.length} Ô`}</button>` : ''}
      <button type="button" data-op="cancelHacRosterImport" ${st.saving ? 'disabled' : ''} class="bg-gray-200 text-gray-800 px-4 py-1.5 rounded font-bold hover:bg-gray-300 disabled:opacity-50">${st.changes.length ? 'Huỷ' : 'Đóng'}</button>
    </div>`;
}
function cancelHacRosterImport() {
  if (hacRosterImport?.saving) return;
  hacRosterImport = null;
  renderHacRosterPreview();
}
async function confirmHacRosterImport() {
  const st = hacRosterImport;
  if (!st || st.saving || !st.changes.length) return;
  st.saving = true; st.done = 0;
  let written = 0, late = [], error = '';
  try {
    for (let i = 0; i < st.changes.length; i += 200) {
      setHacRosterStatus(`⏳ Đang ghi ${i}/${st.changes.length} ô, vui lòng không đóng trang...`);
      renderHacRosterPreview();
      const items = st.changes.slice(i, i + 200).map(({ employeeCode, workDate, shiftTemplateId }) => ({ employeeCode, workDate, shiftTemplateId }));
      const res = await fetch('/api/shift-roster/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ store: st.store, importId: st.importId, items }) });
      if (res.status === 401) { st.saving = false; return handleSessionExpired(); }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { error = data.error || 'Không ghi được'; break; }
      written += data.changed; late.push(...(data.skipped || [])); st.done = i + items.length;
    }
  } catch (e) { error = `Không thể kết nối tới máy chủ: ${e.message}`; }
  st.saving = false;
  if (error) {
    setHacRosterStatus(`⛔ ${error}. Đã ghi ${written} ô. Bấm Xác Nhận lại để ghi tiếp, ô đã ghi không bị ghi trùng.`);
    renderHacRosterPreview();
  } else {
    hacRosterImport = null;
    renderHacRosterPreview();
    showHacRosterDays(st.days);
    setHacRosterStatus(`✅ Đã ghi ${written} ô lịch phân ca.${late.length ? ` Bỏ qua ${late.length} ô vì vừa có thay đổi: ${late.slice(0, 3).map(c => `${c.employeeCode} ${formatDateVN(c.workDate)} (${c.reason})`).join('; ')}` : ''}`);
  }
  loadHacRosterGrid();
}

// Lịch vừa ghi nằm ngoài khoảng ngày đang xem (đổi ngày trong file) thì chuyển bảng tới đó. Bảng chỉ hiện tối đa 62 ngày.
function showHacRosterDays(days) {
  const from = document.getElementById('hacRosterFrom'), to = document.getElementById('hacRosterTo');
  if (!days?.length || (from.value <= days[0] && to.value >= days.at(-1))) return;
  const limit = new Date(`${days[0]}T00:00:00`);
  limit.setDate(limit.getDate() + 61);
  from.value = days[0];
  to.value = days.at(-1) < hacLocalDay(limit) ? days.at(-1) : hacLocalDay(limit);
}

function openHacRosterModal() {
  document.getElementById('hacRosterForm').reset();
  sddSetOptions('hacRosterStoreDatalist', DB.stores || []);
  if (currentUser?.posType === 'STORE') document.getElementById('hacRosterStoreCode').value = currentUser.dept || '';
  onHacRosterStoreChange();
  renderDynamicInputsForModule('HAC_ROSTER', 'dynamicFieldsContainer_HAC_ROSTER');
  document.getElementById('hacRosterModal').classList.remove('hidden');
}
// Chỉ hiện ca áp dụng cho siêu thị đang chọn (v33.32).
function onHacRosterStoreChange() {
  const store = document.getElementById('hacRosterStoreCode').value.trim(), sel = document.getElementById('hacRosterShiftTemplateId'), keep = sel.value;
  sel.innerHTML = (store ? RosterCore.templatesForStore(DB.shiftTemplates, store) : []).map(t => `<option value="${t.id}">${escapeHtml(t.shiftCode)} — ${escapeHtml(t.shiftName)} (${escapeHtml(hacShiftTimes(t))})</option>`).join('') || '<option value="">Chọn siêu thị trước</option>';
  if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
}
function closeHacRosterModal() { document.getElementById('hacRosterModal').classList.add('hidden'); }

async function submitHacRoster(e) {
  e.preventDefault();
  const employeeCode = document.getElementById('hacRosterEmployeeCode').value.trim();
  const workDate = document.getElementById('hacRosterWorkDate').value;
  const shiftTemplateId = Number(document.getElementById('hacRosterShiftTemplateId').value);
  const storeCode = document.getElementById('hacRosterStoreCode').value.trim();
  if (!employeeCode || !workDate || !shiftTemplateId || !storeCode) return alert('⛔ Vui lòng điền đủ thông tin.');
  let customData;
  try {
    customData = await collectDynamicFieldsData('HAC_ROSTER');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  try {
    await callCreateAction('shiftRoster', { employeeCode, workDate, shiftTemplateId, storeCode, customData });
    closeHacRosterModal();
    await initDatabase(currentUser);
    renderHacRosterView();
    alert('✅ Đã phân ca.');
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

async function cancelHacRoster(id) {
  if (!confirm('Huỷ dòng phân ca này?')) return;
  try {
    const result = await callRecordAction('shiftRoster', id, 'cancel', {});
    hacApplyRosterUpdate(result.item);
    loadHacRosterGrid();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

function approveHacSwapRequest(id) {
  const s = (DB.shiftSwapRequests || []).find(x => x.id === id);
  if (!s) return;
  showConfirmModal({
    title: 'Xác Nhận Phê Duyệt',
    bodyHTML: `Bạn có chắc chắn muốn <b>duyệt</b> yêu cầu đổi ca giữa <b>${escapeHtml(s.requesterEmployeeCode)}</b> và <b>${escapeHtml(s.targetEmployeeCode)}</b> không?`,
    confirmLabel: 'Duyệt',
    onConfirm: () => approveHacSwapRequestConfirmed(id)
  });
}
async function approveHacSwapRequestConfirmed(id) {
  if (!(await approvalAuthReady())) return;
  try {
    const result = await callRecordAction('shiftSwapRequests', id, 'approve', {});
    hacApplySwapUpdate(result.item);
    await initDatabase(currentUser);
    renderHacRosterView();
    showApprovalToast('✅ Đã duyệt đổi ca.');
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}
async function rejectHacSwapRequest(id) {
  const reason = (prompt('Lý do từ chối:') || '').trim();
  if (!reason) return;
  try {
    const result = await callRecordAction('shiftSwapRequests', id, 'reject', { reason });
    hacApplySwapUpdate(result.item);
    renderHacRosterView();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===================== "Quản Lý" và "Cấu Hình" =====================
function renderHacManageView() {
  initHacBoardFilters();
  initHacPunchFilters();
  initHacOtSettleFilters();
  reloadHacBoard();
}
function renderHacConfigView() {
  loadHacSource();
  renderHacHoConfigForm();
  renderHacHolidayTable();
  renderHacShiftTemplateTable();
  renderAttendanceClockApiKeysTable();
  // Tải Mẫu/Xuất/Nhập Excel cho Ngày Lễ + Mẫu Ca (#objectCatalogExcelTools_publicHolidays/_shiftTemplates,
  // xem OBJECT_CATALOG_EXCEL_CONFIG ở core.js).
  initObjectCatalogExcelToolsAll();
}


// ===================== Bảng Công & Giải Trình (v32.94) — dữ liệu từ /api/attendance-board =====================
const HAC_EXPLAIN_TYPES = { LATE: 'Xin đi muộn', EARLY: 'Xin về sớm', LATE_EARLY: 'Xin đi muộn, về sớm', FORGOT: 'Quên chấm công', BUSINESS: 'Công tác ngoài', SUDDEN: 'Nghỉ đột xuất', OTHER: 'Lý do khác' };
const HAC_EXPLAIN_HINTS = {
  FORGOT: 'Được duyệt thì hệ thống điền giờ này và tính đủ công.', BUSINESS: 'Được duyệt thì tính đủ công.',
  SUDDEN: 'Chỉ ghi nhận lý do, không tính công. Muốn trừ vào phép năm thì chọn Phép năm ở cột Lý Do.'
};
const hacPlanText = (p) => [p.in && `đến lúc ${p.in}`, p.out && `về lúc ${p.out}`].filter(Boolean).join(', ');
const hacChip = (color, text) => `<span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${{ g: 'bg-green-100 text-green-700', a: 'bg-amber-100 text-amber-700', r: 'bg-red-100 text-red-700', b: 'bg-blue-100 text-blue-700', x: 'bg-gray-200 text-gray-600' }[color]}">${text}</span>`;
function hacStatusChip(r) {
  const icon = r.flags.includes('ABSENT') ? '🚫' : r.flags.includes('MISSING') ? '❓' : r.flags.length ? '⏰' : r.status === 'LEAVE' ? '🌴' : r.status === 'TRIP' ? '💼' : '';
  const color = r.flags.includes('ABSENT') || r.flags.includes('MISSING') ? 'r' : r.flags.length ? 'a' : r.status === 'OK' ? (r.statusText === 'Đủ công' ? 'g' : 'x') : 'b';
  return hacChip(color, `${icon} ${escapeHtml(r.statusText)}`.trim());
}
// Cột Lý Do: loại giải trình hoặc loại nghỉ. Cột Giải Thích Chi Tiết: hacExplainText(r, true).
function hacReasonText(r) {
  if (r.explain && !r.draft) return `<b>${escapeHtml(HAC_EXPLAIN_TYPES[r.explain.type] || r.explain.type)}</b>`;
  return r.autoText && ['LEAVE', 'TRIP'].includes(r.status) ? `<b>${escapeHtml(r.statusText)}</b>` : '';
}
// Cột Đi Muộn, Về Sớm: số phút trong ngày (ca gãy cộng cả hai buổi); thiếu giờ chấm thì chưa biết, ghi "?".
function hacMinutesHTML(min, missing, what) {
  if (min > 0) return `<b class="text-red-800">${min >= 60 ? `${Math.floor(min / 60)} giờ ${min % 60 ? `${min % 60} phút` : ''}` : `${min} phút`}</b>`;
  return missing ? `<b class="text-red-800" title="Thiếu giờ chấm nên chưa biết có ${what} không">?</b>` : '';
}
const hacLateEarlyCells = (r) => [[r.lateMin, r.missIn, 'Đi Muộn', 'đi muộn'], [r.earlyMin, r.missOut, 'Về Sớm', 'về sớm']].map(([min, miss, label, what]) => { const html = hacMinutesHTML(min, miss, what); return `<td class="p-2 text-center ${html ? '' : 'hws-none'}" data-label="${label}">${html}</td>`; }).join('');
// Số phút đã có cột riêng thì cột Tình Trạng chỉ ghi tên tình trạng.
function hacStatusBrief(r) {
  if (!r.flags.some(f => f === 'LATE' || f === 'EARLY')) return hacStatusChip(r);
  const rest = r.statusText.split(', ').filter(x => !/^(Đi muộn|Về sớm)/.test(x)), own = [r.flags.includes('LATE') && 'đi muộn', r.flags.includes('EARLY') && 'về sớm'].filter(Boolean), text = [...rest, ...own].join(', ');
  return hacStatusChip({ ...r, statusText: text[0].toUpperCase() + text.slice(1) });
}
function hacExplainText(r, detail) {
  const e = r.explain;
  const parts = [];
  if (r.autoText) parts.push(`<span class="font-semibold text-blue-700">${escapeHtml(r.autoText)}</span>`);
  (e?.previous || []).forEach(p => parts.push(`<span class="text-gray-500">Đã duyệt: ${escapeHtml(HAC_EXPLAIN_TYPES[p.type] || p.type)}${p.plan ? ` (đăng ký trước ${escapeHtml(hacPlanText(p.plan))})` : ''}, ${escapeHtml(p.reason)}</span>`));
  if (e) {
    parts.push(`${detail ? '' : `<b>${escapeHtml(HAC_EXPLAIN_TYPES[e.type] || e.type)}</b>`}${e.plan ? `${detail ? 'Đ' : ' (đ'}ăng ký trước ${escapeHtml(hacPlanText(e.plan))}${detail ? '' : ')'}` : ''}${detail && !e.plan ? '' : ': '}${escapeHtml(e.reason)}${e.timeIn ? ` (${escapeHtml(e.timeIn)} – ${escapeHtml(e.timeOut)}${e.timeIn2 ? `, ${escapeHtml(e.timeIn2)} – ${escapeHtml(e.timeOut2)}` : ''})` : ''}`);
    (e.managerNotes || []).forEach(n => parts.push(`<span class="text-teal-800">💬 ${escapeHtml(n.name)}: ${escapeHtml(n.text)}</span>`));
    if (e.status === 'REJECTED') parts.push(`<span class="text-red-600">${escapeHtml(e.decidedByName || '')} từ chối: ${escapeHtml(e.rejectReason || '')}</span>`);
  } else if (!r.autoText && !r.draft && r.flags.length) parts.push('<i class="text-gray-500">Chưa giải trình</i>');
  return parts.join('<br>');
}
const HAC_RESULT_CHIPS = { NEED: ['r', 'Cần giải trình'], EXPIRED: ['x', 'Quá hạn giải trình'], PENDING: ['x', '⏳ Chờ duyệt'], DONE: ['g', '✅ Đã duyệt'] };
const hacResultChip = (r) => (HAC_RESULT_CHIPS[r.result] ? hacChip(...HAC_RESULT_CHIPS[r.result]) : '');
const hacDayLabel = (d) => `${['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(`${d}T00:00:00`).getDay()]} ${formatDateVN(d)}`;
const hacStat = (cls, label, value) => `<div class="${cls} border rounded p-3"><div class="text-[11px] font-semibold text-gray-600">${label}</div><div class="text-lg font-bold mt-1">${value}</div></div>`;
const hacLocalDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
async function hacBoardApi(path, method = 'GET', body) {
  const res = await fetch(`/api/attendance-board${path}`, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || 'Không kết nối được máy chủ'), { status: res.status });
  return json;
}

// ----- Của Tôi: xem theo tháng, đủ mọi ngày (v33.26) -----
let hacSelfRows = [], hacSelfSeq = 0, hacSelfData = null, hacSelfFilter = 'ALL';
const HAC_SELF_FILTERS = [['ALL', 'Tất cả ngày', () => true], ['NEED', 'Cần giải trình', r => r.result === 'NEED' && !r.draft], ['DRAFT', 'Đã điền, chưa gửi', r => !!r.draft], ['EXPIRED', 'Quá hạn', r => r.result === 'EXPIRED'], ['PENDING', 'Chờ duyệt', r => r.result === 'PENDING' || r.explain?.status === 'PENDING'], ['DONE', 'Đã duyệt', r => r.result === 'DONE' || hacExplained(r)]];
const HAC_CAL_OPEN = 'hacSelfCalOpen';
function moveHacSelfMonth(step) {
  const el = document.getElementById('hacSelfMonth'), [y, m] = (el.value || hacLocalDay(new Date()).slice(0, 7)).split('-').map(Number);
  el.value = hacLocalDay(new Date(y, m - 1 + Number(step), 1)).slice(0, 7); return loadHacSelfBoard();
}
function setHacSelfFilter(k) { hacSelfFilter = k; drawHacSelfTable(); }
async function loadHacSelfBoard() {
  hacInlineReset(); if ([...hacInline.values()].some(s => (s.dirty && !s.bad) || s.saving)) await flushHacInline(); // lưu nốt phần đang gõ trước khi tải lại
  const monthEl = document.getElementById('hacSelfMonth');
  if (!monthEl.value) monthEl.value = hacLocalDay(new Date()).slice(0, 7);
  const [y, m] = monthEl.value.split('-').map(Number), month = monthEl.value;
  const seq = ++hacSelfSeq, set = (id, html) => { document.getElementById(id).innerHTML = html; };
  const emptyEl = document.getElementById('hacSelfAttendanceEmpty');
  emptyEl.textContent = '⏳ Đang tải...';
  let data;
  try { data = await hacBoardApi(`/self?from=${month}-01&to=${hacLocalDay(new Date(y, m, 0))}`); } catch (err) {
    if (seq === hacSelfSeq) { hacSelfRows = []; hacSelfData = null; for (const id of ['hacSelfAttendanceBody', 'hacSelfSummary', 'hacSelfCalendar', 'hacSelfFilter', 'hacSelfDeadline', 'hacSelfLeaveSum']) set(id, ''); set('hacSelfSendBar', ''); emptyEl.textContent = `⛔ ${err.message}`; }
    return;
  }
  if (seq !== hacSelfSeq) return;
  hacSelfRows = data.rows; hacSelfData = { ...data, month };
  hacInline.forEach((s, day) => { if (!s.dirty && !s.saving) hacInline.delete(day); }); hacInlineOpen.clear();
  const s = data.summary, late = data.rows.filter(r => r.result === 'EXPIRED').length, need = data.rows.filter(r => r.result === 'NEED' && !r.draft).length;
  const stat = (tone, label, n) => `<div class="hac-tone ${tone} border rounded-lg px-3 py-2.5"><div class="text-xs font-semibold">${label}</div><div class="text-2xl font-extrabold leading-tight mt-0.5" ${label === 'Cần giải trình' ? 'data-need' : ''}>${n}</div></div>`;
  set('hacSelfSummary', stat('hac-tone-ok', 'Ngày đủ công', s.ok) + stat('hac-tone-leave', 'Nghỉ có đơn, công tác', s.leave) + stat('hac-tone-wait', 'Đi muộn, về sớm', s.lateEarly) + (need || !late ? stat(need ? 'bg-red-100 text-red-800 hac-day-need' : 'hac-tone-none', 'Cần giải trình', need) : stat('bg-slate-300 text-slate-900 hac-day-late', 'Quá hạn, chưa giải trình', late)));
  const name = `${String(m).padStart(2, '0')}/${y}`, box = document.getElementById('hacSelfDeadline'), future = data.today && `${month}-01` > data.today;
  box.className = `rounded border p-2 text-xs empty:hidden ${data.open && !data.locked ? 'bg-blue-50 border-blue-200 text-blue-900' : 'bg-gray-50 text-gray-700'}`;
  box.innerHTML = data.noProfile || future ? '' : data.locked ? `🔒 Kỳ lương ${escapeHtml(data.locked)} đã chốt nên tháng ${name} chỉ xem lại. Cần sửa thì báo Nhân Sự.` : data.open ? `Công tháng ${name} giải trình lúc nào cũng được, đến hết <b>${formatDateVN(data.until)}</b>. Chọn Lý Do và gõ Giải Thích Chi Tiết ngay trong bảng, hệ thống tự lưu. Xong cả tháng thì bấm <b>Gửi Duyệt</b> một lần.` : `🔒 Tháng ${name} đã hết hạn giải trình (${formatDateVN(data.until)}), chỉ xem lại. Cần sửa thì báo Nhân Sự.`;
  document.getElementById('hacSelfBoardNote').textContent = 'Ngày có đơn nghỉ phép, nghỉ bù hoặc đăng ký đi muộn, về sớm đã duyệt thì hệ thống tự điền, không phải giải trình lại. Cần sửa thì bấm Sửa Giải Trình.';
  drawHacSelfCalendar(); drawHacSelfTable(); drawHacSelfSendBar(); hacLvInfo = new Map(); hacLvTotals = {}; previewHacLeaves();
}
const hacDayOff = (r) => r.blank && /^(Ngày nghỉ|Nghỉ lễ|Không có ca)/.test(r.statusText || '');
// Màu của một ngày, dùng chung cho lịch và bảng.
function hacDayTone(r) {
  if (r.draft) return 'draft';
  if (r.result === 'NEED') return 'need'; if (r.result === 'EXPIRED') return 'late'; if (r.result === 'PENDING' || r.explain?.status === 'PENDING') return 'wait';
  if (r.blank) return hacDayOff(r) ? 'off' : 'none'; if (r.status === 'LEAVE' || r.status === 'TRIP') return 'leave'; return r.result === 'DONE' || r.statusText === 'Đủ công' ? 'ok' : 'none';
}
const HAC_CAL_TONES = { need: ['bg-red-100 hac-day-need text-red-800', 'Cần giải trình'], draft: ['bg-amber-50 text-amber-950 hac-day-draft', 'Đã điền, chưa gửi'], wait: ['hac-tone hac-tone-wait', 'Chờ duyệt'], ok: ['hac-tone hac-tone-ok', 'Đủ công, đã duyệt'], leave: ['hac-tone hac-tone-leave', 'Nghỉ có đơn, công tác'], late: ['bg-slate-300 text-slate-900 hac-day-late', 'Quá hạn giải trình'], none: ['hac-tone hac-tone-none', 'Chưa tính công, chưa tới'], off: ['hac-tone hac-tone-off', 'Ngày nghỉ, không có ca'] };
function drawHacSelfCalendar() {
  const el = document.getElementById('hacSelfCalendar'), box = document.getElementById('hacSelfCalBox'), rows = hacSelfRows; if (!rows.length) { el.innerHTML = ''; box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  if (!box.dataset.ready) { box.dataset.ready = '1'; try { box.open = localStorage.getItem(HAC_CAL_OPEN) !== '0'; } catch (e) { /* chỉ là ghi nhớ */ } box.addEventListener('toggle', () => { try { localStorage.setItem(HAC_CAL_OPEN, box.open ? '1' : '0'); } catch (e) { /* như trên */ } }); }
  const lead = (new Date(`${rows[0].workDate}T00:00:00`).getDay() + 6) % 7;
  el.innerHTML = `<div class="grid grid-cols-7 gap-1">${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(d => `<div class="text-center font-bold rounded py-1.5 text-white ${d === 'T7' || d === 'CN' ? 'bg-slate-500' : 'bg-slate-700'}">${d}</div>`).join('')}${'<div></div>'.repeat(lead)}${rows.map(r => {
    const tone = hacDayTone(r), text = tone === 'need' ? `⚠️ ${r.statusText}` : tone === 'late' ? `Quá hạn: ${r.statusText}` : tone === 'draft' ? '✍️ Đã điền' : tone === 'wait' ? '⏳ Chờ duyệt' : r.statusText;
    return `<button type="button" data-op="showHacSelfDay" data-arg0="'${r.workDate}'" title="${escapeHtml(`${hacDayLabel(r.workDate)}: ${r.statusText}`)}" class="border rounded-lg p-1 md:p-1.5 min-h-[46px] md:min-h-[62px] flex flex-col items-start text-left text-[10px] md:text-xs leading-tight ${HAC_CAL_TONES[tone][0]} ${r.workDate === hacSelfData.today ? 'ring-2 ring-teal-700 ring-offset-1' : ''}"><b class="text-xs md:text-base leading-tight">${Number(r.workDate.slice(8))}</b>${r.in || r.out ? `<span class="font-semibold">${escapeHtml(r.in || '--')} – ${escapeHtml(r.out || '--')}</span>` : ''}<span class="break-words max-w-full">${escapeHtml(text)}</span></button>`;
  }).join('')}</div><div class="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-slate-700">${Object.values(HAC_CAL_TONES).map(([cls, label]) => `<span class="inline-flex items-center gap-1"><i class="inline-block w-3.5 h-3.5 rounded border ${cls}"></i>${label}</span>`).join('')}</div>`;
}
// Bấm một ngày trên lịch: đưa tới dòng của ngày đó, ngày cần giải trình thì đặt luôn con trỏ vào ô lý do.
function showHacSelfDay(workDate) {
  const r = hacSelfRows.find(x => x.workDate === workDate); if (!r) return; if (r.explain?.status === 'PENDING' && r.result === 'NEED') return openHacExplainModal(workDate);
  if (!HAC_SELF_FILTERS.find(([k]) => k === hacSelfFilter)[2](r)) setHacSelfFilter('ALL');
  const row = hacSelfRowEl(workDate); if (row && hacCanInline(r)) return focusHacInline(workDate); if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('bg-yellow-100'); setTimeout(() => row.classList.remove('bg-yellow-100'), 1500); }
}
function drawHacSelfFilter() {
  document.getElementById('hacSelfFilter').innerHTML = hacSelfRows.length ? HAC_SELF_FILTERS.map(([k, label, fn]) => `<button type="button" data-op="setHacSelfFilter" data-arg0="${k}" ${k === hacSelfFilter ? 'aria-current="true"' : ''} class="px-3 py-1 rounded-full border text-xs font-bold ${k === hacSelfFilter ? 'bg-teal-50 border-teal-500 text-teal-800' : 'bg-white text-gray-700 hover:bg-gray-50'}">${label}${k === 'ALL' ? '' : ` (${hacSelfRows.filter(fn).length})`}</button>`).join('') : '';
}
function drawHacSelfTable() {
  const [, , keep] = HAC_SELF_FILTERS.find(([k]) => k === hacSelfFilter), rows = hacSelfRows.filter(keep), emptyEl = document.getElementById('hacSelfAttendanceEmpty');
  drawHacSelfFilter();
  emptyEl.textContent = rows.length ? '' : hacSelfRows.length ? 'Không có ngày nào thuộc nhóm này trong tháng.' : 'Chưa có dữ liệu chấm công trong tháng này.';
  document.getElementById('hacSelfAttendanceBody').innerHTML = rows.map(r => `
    <tr data-day="${r.workDate}" class="${hacSelfRowClass(r)}">
      <td class="p-2 whitespace-nowrap">${hacDayLabel(r.workDate)}</td><td class="p-2">${escapeHtml(r.shift)}</td>
      <td class="p-2 hac-time">${r.in || '—'}</td><td class="p-2 hac-time">${r.out || '—'}</td>${hacLateEarlyCells(r)}<td class="p-2">${r.blank ? escapeHtml(r.statusText) : hacStatusBrief(r)}</td>
      <td class="p-2 ${hacCanInline(r) ? 'hac-inline' : hacReasonText(r) ? '' : 'hws-none'}">${hacSelfTypeHTML(r)}</td><td class="p-2 hac-span ${hacSpanClass(r)}">${hacSpanHTML(r)}</td><td class="p-2 hac-hours ${hacHoursHTML(r) ? '' : 'hws-none'}">${hacHoursHTML(r)}</td><td class="p-2 ${hacCanInline(r) ? 'hac-inline hac-detail' : ''}">${hacSelfExplainHTML(r)}</td><td class="p-2 space-y-1">${hacSelfStatusHTML(r)}</td>
    </tr>`).join(''); hacFitGrid();
}
const hacSpanClass = (r) => (hacCanInline(r) && hacIsLeaveType(hacInlineOf(r).type) ? 'hac-inline' : hacSpanHTML(r) ? '' : 'hws-none');
const hacSelfRowClass = (r) => `border-b ${r.result === 'NEED' && !r.draft ? 'bg-red-100 text-red-900 hac-row-need' : r.draft ? 'bg-amber-50 hac-row-draft' : r.blank ? `${hacDayOff(r) ? 'bg-slate-200' : 'bg-slate-50'} text-slate-600` : 'hover:bg-gray-50'} ${(r.blank && !hacCanInline(r)) || (r.status === 'OK' && !r.explain && !r.autoText) ? 'hws-mini' : ''}`;

// ----- Điền giải trình ngay trong bảng (v33.48): gõ xong tự lưu, chưa gửi; xong cả tháng bấm Gửi Duyệt một lần -----
// Ngày → { type, reason, timeIn..., dirty, bad, saving, msg }. Giữ qua các lần vẽ lại, phần chưa lưu được không mất khi tải lại bảng hay đổi tháng.
let hacInline = new Map(), hacInlineOwner = '', hacInlineOpen = new Set();
function hacInlineReset() { const me = currentUser?.username || ''; if (hacInlineOwner === me) return; hacInline.forEach(s => clearTimeout(s.timer)); hacInline = new Map(); hacInlineOpen = new Set(); hacInlineOwner = me; }
// Ngày đã gửi, đang chờ duyệt thì sửa ở hộp thoại vì bấm là gửi thẳng tới người duyệt.
const hacCanInline = (r) => (r.explain?.status !== 'PENDING' || r.offOpen) && (r.result === 'NEED' || !!r.draft || ((r.editable || r.offOpen) && hacInlineOpen.has(r.workDate)));
function hacExplainTypesOf(r) {
  if (r.offOpen) return []; // chưa có dữ liệu chấm công: chỉ khai nghỉ được
  const canForget = r.flags.includes('MISSING') || r.flags.includes('ABSENT');
  return [r.flags.includes('LATE') && 'LATE', r.flags.includes('EARLY') && 'EARLY', canForget && 'FORGOT', 'BUSINESS', r.flags.includes('ABSENT') && 'SUDDEN', 'OTHER'].filter(Boolean);
}
// Ngày vắng chọn thêm được loại nghỉ như ở đơn nghỉ phép: 'LEAVE:<mã loại>'. Bấm Gửi Duyệt thì hệ thống nộp đơn nghỉ cho ngày đó.
// Ngày đi muộn, về sớm (v33.91): loại nghỉ theo giờ. Xem module-conghop-nghigt.js.
const hacLeaveOptions = (r) => { const unit = r.result === 'DONE' ? '' : hacLeaveUnit(r); /* đăng ký trước đã duyệt lo đủ thì không trừ phép nữa */ return unit ? (hacSelfData?.leaveTypes || []).filter(x => { const u = x.units || ['DAY']; return u.includes(unit) || (unit === 'HOUR' && u.includes('HALF')); }).map(x => [`LEAVE:${x.id}`, x.label]) : []; };
const hacDraftType = (d) => (d?.type === 'LEAVE' ? `LEAVE:${d.leaveTypeId}` : d?.type);
function hacInlineOf(r) {
  if (!hacInline.has(r.workDate)) {
    const leaves = hacLeaveOptions(r).map(([k]) => k), types = [...hacExplainTypesOf(r), ...leaves], old = r.draft || r.oldDraft, from = old || (r.explain?.plan ? null : r.explain), s = { type: types.includes(hacDraftType(from)) ? hacDraftType(from) : leaves.length && hacWholeDay(r) ? '' : types[0] || '', reason: old?.reason || '', half: hacHalves(r).some(([v]) => v === old?.half) ? old.half : hacHalfAbsent(r) ? (r.leaveReqs.some(l => l.startTime && l.startTime < '12:00') ? 'PM' : 'AM') : hacOpenFlags(r).includes('LATE') ? 'AM' : 'PM', msg: '' };
    HAC_EXPLAIN_TIMES.forEach(([key], i) => { s[key] = from?.[key] || r.slots[i < 2 ? 0 : 1]?.[i % 2 ? 'out' : 'in'] || ''; });
    HAC_LEAVE_TIMES.forEach((key, i) => { s[key] = old?.type === 'LEAVE' ? old[key] || '' : r.leaveSlots?.[i < 2 ? 'LATE' : 'EARLY']?.[i % 2] || ''; });
    hacInline.set(r.workDate, s);
  }
  return hacInline.get(r.workDate);
}
function hacTypeOptions(r, value) {
  const opt = ([k, t]) => `<option value="${escapeHtml(k)}" ${k === value ? 'selected' : ''}>${escapeHtml(t)}</option>`, leaves = hacLeaveOptions(r), own = hacExplainTypesOf(r).map(t => [t, HAC_EXPLAIN_TYPES[t]]);
  if (!leaves.length) return own.map(opt).join('');
  return `${value ? '' : opt(['', '-- Chọn lý do --'])}<optgroup label="Nghỉ, duyệt là hợp lệ, không cần làm đơn">${leaves.map(opt).join('')}</optgroup>${own.length ? `<optgroup label="Giải trình công">${own.map(opt).join('')}</optgroup>` : ''}`;
}
const HAC_LEAVE_HINT = 'Giải trình được duyệt là hợp lệ, không cần làm đơn nghỉ.';
const HAC_INLINE_BOX = 'border rounded px-2 py-1.5 bg-white text-slate-900';
function hacSelfTypeHTML(r) {
  if (!hacCanInline(r)) return hacReasonText(r) || hacReqLines(r, l => `<div><b>${escapeHtml(l.label)}</b></div>`);
  return `<select data-op-change="setHacInline" data-arg0="'${r.workDate}'" data-arg1="type" data-arg-value="2" aria-label="Lý do ngày ${formatDateVN(r.workDate)}" ${hacMonthSending ? 'disabled' : ''} class="${HAC_INLINE_BOX} font-semibold w-full md:w-[118px]">${hacTypeOptions(r, hacInlineOf(r).type)}</select>`;
}
function hacSelfExplainHTML(r) {
  if (!hacCanInline(r)) return hacExplainText(r, true) + hacReqDetail(r) + (r.draft ? `<div class="text-amber-900">✍️ ${escapeHtml(r.draft.reason)}</div>` : '');
  const s = hacInlineOf(r), day = `'${r.workDate}'`, label = `ngày ${formatDateVN(r.workDate)}`, split = r.slots.length === 2, box = HAC_INLINE_BOX;
  const time = (key, name) => `<label class="flex items-center gap-1 text-slate-700">${name}<input type="time" value="${escapeHtml(s[key])}" data-op-input="setHacInline" data-op-change="commitHacInline" data-arg0="${day}" data-arg1="${key}" data-arg-value="2" aria-label="${name} thực tế ${label}" ${hacMonthSending ? 'disabled' : ''} class="${box}"></label>`;
  const before = `${r.explain && !r.explain.plan ? `Lần trước: ${hacReasonText({ explain: r.explain })}. ` : ''}${hacExplainText({ ...r, draft: r.draft || {} }, true)}${hacReqDetail(r)}`;
  return `${before ? `<div class="mb-1.5">${before}</div>` : ''}${r.oldDraft ? '<div class="mb-1.5 text-red-800 font-semibold">Ngày này có tình trạng mới sau lúc điền. Vui lòng xem lại rồi bấm Lưu Lại.</div>' : ''}
    <div class="flex"><input type="text" maxlength="500" value="${escapeHtml(s.reason)}" placeholder="Nhập giải thích chi tiết" data-op-input="setHacInline" data-op-change="commitHacInline" data-arg0="${day}" data-arg1="reason" data-arg-value="2" aria-label="Giải thích chi tiết ${label}" ${hacMonthSending ? 'disabled' : ''} class="${box} w-full min-w-[120px]"></div>
    ${s.type === 'FORGOT' ? `<div class="hac-inline-row flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-1.5">${split ? '<b class="text-slate-700">Buổi 1</b>' : ''}${time('timeIn', 'Giờ đến')}${time('timeOut', 'Giờ về')}${split ? `<b class="text-slate-700">Buổi 2</b>${time('timeIn2', 'Giờ đến')}${time('timeOut2', 'Giờ về')}` : ''}</div>` : ''}
    <div data-hint class="mt-1 text-[11px] text-slate-700 empty:hidden">${escapeHtml(hacIsLeaveType(s.type) ? HAC_LEAVE_HINT : HAC_EXPLAIN_HINTS[s.type] || '')}</div>`;
}
function hacSelfStatusHTML(r) {
  const btn = (op, text, cls = 'bg-white border hover:bg-gray-50 text-gray-800') => `<button type="button" data-op="${op}" data-arg0="'${r.workDate}'" ${hacMonthSending ? 'disabled' : ''} class="${cls} px-2 py-1 rounded text-[11px] font-bold whitespace-nowrap">${text}</button>`;
  if (hacCanInline(r)) {
    const s = hacInlineOf(r), chip = s.saving ? hacChip('x', '⏳ Đang lưu') : s.msg ? `<div role="alert" class="text-red-800 font-bold">⚠️ ${escapeHtml(s.msg)}</div>` : s.dirty ? hacChip('x', 'Chưa lưu') : r.draft ? hacChip('a', '💾 Đã điền, chưa gửi') : r.result === 'NEED' ? hacChip('r', 'Chưa điền') : '';
    return `<span data-chip>${chip}</span> <span data-btns>${r.oldDraft ? btn('resaveHacInline', '💾 Lưu Lại', 'bg-teal-600 text-white hover:bg-teal-700') : ''} ${r.draft || r.oldDraft ? btn('clearHacDraft', '🗑️ Bỏ') : r.result !== 'NEED' ? btn('closeHacInline', 'Thôi') : ''}</span>${hacReqBtns(r)}`;
  }
  const planOnly = r.explain?.plan && r.explain.status === 'PENDING' && !r.flags.length, sent = r.explain?.status === 'PENDING', auto = r.autoText && !sent && !r.draft && !['EXPIRED', 'PENDING'].includes(r.result);
  return `${auto ? (hacExplained(r) ? hacChip('g', '✅ Đã duyệt') : hacChip('b', '🔄 Tự động theo đơn')) : hacResultChip(r)}${hacStepText(r)} ${r.offOpen ? btn('openHacInline', '🌴 Khai Nghỉ') : planOnly ? '' : sent ? btn('openHacExplainModal', hacInfoOpen(r.explain) ? '✍️ Bổ Sung' : '✍️ Sửa') : r.editable ? btn('openHacInline', '✍️ Sửa Giải Trình') : ''}${hacReqBtns(r)}`;
}
const hacSelfRowEl = (day) => document.querySelector(`#hacSelfAttendanceBody tr[data-day="${day}"]`);
function openHacInline(day) { hacInlineOpen.add(day); drawHacSelfTable(); focusHacInline(day); }
async function closeHacInline(day) {
  if (await dropHacInline(day)) { await hacBoardApi('/explain-draft', 'POST', { workDate: day, clear: true }).catch(err => alert('⛔ ' + err.message)); return loadHacSelfBoard(); }
  hacInlineOpen.delete(day); drawHacSelfTable(); drawHacSelfSendBar(); previewHacLeaves();
}
// Bỏ phần đang gõ của một ngày. Lượt lưu đang chạy dở thì đợi xong đã, không để nó ghi lại sau khi bỏ. → true nếu có thể đã lưu lên máy chủ.
async function dropHacInline(day) { const s = hacInline.get(day); if (!s) return false; clearTimeout(s.timer); hacInline.delete(day); if (s.chain) await s.chain; return !!s.chain; }
function focusHacInline(day) { const row = hacSelfRowEl(day); if (!row) return; row.scrollIntoView({ block: 'center' }); (row.querySelector('.hac-inline input[type=text]') || row.querySelector('button'))?.focus({ preventScroll: true }); }
// Đang nhấn chuột trong cột Trạng Thái thì khoan vẽ lại ô đó: chữ trạng thái đổi độ dài làm nút chạy khỏi con trỏ, cú bấm bị mất.
let hacPressing = false; const hacPressWait = new Set();
document.addEventListener('pointerdown', (e) => { hacPressing = !!e.target.closest?.('#hacSelfAttendanceBody td:last-child'); }, true);
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { if (!hacPressing) return; setTimeout(() => { hacPressing = false; const days = [...hacPressWait]; hacPressWait.clear(); days.forEach(day => refreshHacInline(day)); }); }, true);
// Chỉ vẽ lại phần quanh ô đang gõ, không đụng ô nhập để không mất con trỏ.
function refreshHacInline(day, all) {
  const r = hacSelfRows.find(x => x.workDate === day), row = hacSelfRowEl(day);
  if (hacPressing) hacPressWait.add(day); else if (r && row) {
    row.className = hacSelfRowClass(r); const cell = row.lastElementChild, next = document.createElement('td'); next.innerHTML = hacSelfStatusHTML(r);
    // Nút không đổi thì để nguyên: rời ô để bấm nút, ô vừa lưu xong vẽ lại nút sẽ nuốt mất cú bấm và làm mất vị trí bàn phím.
    const same = cell.querySelector('[data-btns]')?.innerHTML === next.querySelector('[data-btns]')?.innerHTML && next.querySelector('[data-btns]'); if (same) cell.querySelector('[data-chip]').innerHTML = next.querySelector('[data-chip]').innerHTML; else cell.innerHTML = next.innerHTML;
  }
  if (all) { drawHacSelfCalendar(); drawHacSelfFilter(); const n = document.querySelector('#hacSelfSummary [data-need]'); if (n) n.textContent = hacSelfRows.filter(x => x.result === 'NEED' && !x.draft).length; }
  drawHacSelfSendBar();
}
function setHacInline(day, key, value) {
  const r = hacSelfRows.find(x => x.workDate === day); if (!r) return; const s = hacInlineOf(r); if (s[key] === value) return;
  const follow = key === 'type' || key === 'reason' ? hacFollowDays(day) : []; // các ngày vắng đang cùng một đơn nghỉ đi theo ngày đầu
  s[key] = value; s.dirty = true; s.bad = false; s.msg = ''; s.v = (s.v || 0) + 1; clearTimeout(s.timer); s.timer = setTimeout(() => saveHacInline(day), 1500);
  for (const d of follow) copyHacInline(d, key, value);
  if (key === 'type') [day, ...follow].forEach(redrawHacInlineCells);
  if (key === 'type' || hacIsLeaveType(s.type)) previewHacLeaves();
  refreshHacInline(day);
}
// Lưu lần lượt từng ngày: gõ tiếp trong lúc đang lưu thì lưu thêm một lượt, không để bản cũ đè bản mới.
function saveHacInline(day) {
  const s = hacInline.get(day); if (!s) return Promise.resolve(); clearTimeout(s.timer);
  return (s.chain = (s.chain || Promise.resolve()).then(() => saveHacInlineNow(day, s)));
}
function commitHacInline(day) { saveHacInline(day); } // không trả promise: bộ gọi chung sẽ khoá ô đang gõ trong lúc chờ lưu
async function saveHacInlineNow(day, s) {
  const r = hacSelfRows.find(x => x.workDate === day); if (!s.dirty || hacInline.get(day) !== s) return;
  const v = s.v, reason = s.reason.trim(), keys = s.type === 'FORGOT' ? HAC_EXPLAIN_TIMES.map(([k]) => k).slice(0, !r || r.slots.length === 2 ? 4 : 2) : [], fail = (m) => { s.bad = true; s.msg = m; };
  if (!reason && !r?.draft && !r?.oldDraft) { s.dirty = false; return refreshHacInline(day); } // mới chọn loại, chưa có gì để lưu
  if (reason && !s.type) { fail('Vui lòng chọn lý do trong danh sách'); return refreshHacInline(day); }
  if (reason && r && keys.some(k => !s[k])) { fail(keys.length === 4 ? 'Nhập đủ giờ đến, giờ về của cả hai buổi' : 'Nhập đủ giờ đến và giờ về'); return refreshHacInline(day); }
  const off = reason && hacIsLeaveType(s.type) ? hacLeaveDraftFields(r, s) : {}; if (off.error) { fail(off.error); return refreshHacInline(day); }
  s.saving = true; refreshHacInline(day);
  try {
    const d = await hacBoardApi('/explain-draft', 'POST', reason ? { workDate: day, ...(hacIsLeaveType(s.type) ? { type: 'LEAVE', leaveTypeId: s.type.slice(6), ...off.fields } : { type: s.type }), reason, ...Object.fromEntries(keys.map(k => [k, s[k]])) } : { workDate: day, clear: true });
    const now = hacSelfRows.find(x => x.workDate === day); if (now) { if (d.draft) now.draft = d.draft; else { delete now.draft; if (now.result !== 'NEED') hacInlineOpen.add(day); } delete now.oldDraft; }
    if (s.v === v) s.dirty = false;
  } catch (err) {
    // Nội dung sai thì chờ sửa; mất mạng hay máy chủ lỗi thì tự thử lại, bấm Gửi Duyệt cũng thử lại.
    if (err.status && err.status < 500) { if (s.v === v) fail(err.message); } else { s.saving = false; s.msg = `${err.status ? err.message : 'Mất kết nối'}. Chưa lưu, hệ thống đang thử lại`; s.timer = setTimeout(() => saveHacInline(day), 5000); return refreshHacInline(day, true); }
  }
  s.saving = false; if (!s.bad) s.msg = ''; refreshHacInline(day, true);
  if (s.dirty && !s.bad) return saveHacInlineNow(day, s);
}
function resaveHacInline(day) { const r = hacSelfRows.find(x => x.workDate === day); if (!r) return; const s = hacInlineOf(r); s.dirty = true; s.bad = false; s.msg = ''; s.v = (s.v || 0) + 1; return saveHacInline(day).then(() => drawHacSelfTable()); }
const flushHacInline = () => Promise.all([...hacInline].filter(([, s]) => (s.dirty && !s.bad) || s.saving).map(([day]) => saveHacInline(day)));

// Thanh gửi duyệt: còn ngày chưa điền vẫn gửi được, điền sau thì gửi bổ sung trong hạn.
let hacMonthSending = false;
function drawHacSelfSendBar() {
  const el = document.getElementById('hacSelfSendBar'), d = hacSelfData, drafts = hacSelfRows.filter(r => r.draft), left = hacSelfRows.filter(r => r.result === 'NEED' && !r.draft);
  if (!d?.open || d.locked || !(drafts.length + left.length)) { el.innerHTML = ''; return; }
  const days = left.slice(0, 6).map(r => formatDateVN(r.workDate).slice(0, 5)).join(', ') + (left.length > 6 ? '...' : ''), typing = hacSelfRows.some(r => hacCanInline(r) && hacInline.get(r.workDate)?.dirty && hacInline.get(r.workDate).reason.trim());
  // Khung dựng một lần rồi chỉ đổi chữ: đang bấm Gửi Duyệt mà ô vừa gõ lưu xong thì cú bấm không bị mất.
  if (!document.getElementById('hacSelfSendBtn')) el.innerHTML = `<div class="bg-white border-t-2 border-teal-600 shadow rounded-b p-3 space-y-2 text-xs"><div class="flex flex-wrap justify-between gap-2"><b data-done></b><span data-left class="text-gray-700"></span></div>
    <button type="button" id="hacSelfSendBtn" data-op="sendHacMonth" class="w-full md:w-auto bg-teal-600 text-white px-4 py-2 rounded text-sm font-bold hover:bg-teal-700 disabled:bg-gray-300 disabled:text-gray-600"></button></div>`;
  const btn = document.getElementById('hacSelfSendBtn'); el.querySelector('[data-done]').textContent = `Đã điền ${drafts.length}/${drafts.length + left.length} ngày`; el.querySelector('[data-left]').textContent = left.length ? `Chưa điền: ${days}` : '';
  btn.disabled = hacMonthSending || !(drafts.length || typing); btn.textContent = hacMonthSending ? '⏳ Đang gửi...' : '📨 Gửi Duyệt';
}
// Không trả promise: nút này giữ nguyên trên trang, bộ gọi chung mở khoá lại sẽ đè trạng thái do drawHacSelfSendBar đặt.
let hacMonthAsking = false;
function sendHacMonth() { if (hacMonthSending || hacMonthAsking) return; hacMonthAsking = true; sendHacMonthNow().finally(() => { hacMonthAsking = false; }); }
async function sendHacMonthNow() {
  await flushHacInline(); const stuck = hacSelfRows.filter(r => hacCanInline(r) && (hacInline.get(r.workDate)?.bad || hacInline.get(r.workDate)?.dirty));
  if (stuck.length) { alert(`⛔ Còn ${stuck.length} ngày điền chưa xong:\n${stuck.map(r => `- ${formatDateVN(r.workDate)}: ${hacInline.get(r.workDate).msg}`).join('\n')}`); return focusHacInline(stuck[0].workDate); }
  await loadHacSelfBoard(); // đọc lại máy chủ: có thể vừa sửa ở cửa sổ hoặc máy khác
  const d = hacSelfData; if (!d) return; const drafts = hacSelfRows.filter(r => r.draft), left = hacSelfRows.filter(r => r.result === 'NEED' && !r.draft); if (hacMonthSending || !drafts.length) return;
  const days = (list) => list.map(r => formatDateVN(r.workDate).slice(0, 5)).join(', '), name = d.month.split('-').reverse().join('/'), leaves = drafts.filter(r => r.draft.type === 'LEAVE'), own = drafts.filter(r => r.draft.type !== 'LEAVE');
  if (leaves.length) await runHacLeavePreview(); const jobs = hacDraftJobs(leaves), info = (j) => { const x = hacLvInfo.get(j.key); return !x ? '' : x.error ? ` (⚠️ chưa gửi được: ${x.error})` : `: ${hacNum3(x.hours)} giờ = ${hacNum3(x.compDays ?? x.daysCount)} ngày`; };
  const lines = [own.length && `- Gửi ${own.length} ngày: ${days(own)}`, jobs.length && `- Xin nghỉ ${jobs.length} lần, được duyệt là hợp lệ, không cần làm đơn:\n${jobs.map(j => `   ${hacJobText(j)}${info(j)}`).join('\n')}`, left.length && `- CHƯA ĐIỀN ${left.length} ngày: ${days(left)}. Các ngày này chưa được gửi, điền rồi gửi bổ sung đến hết ${formatDateVN(d.until)}.`].filter(Boolean);
  if (!confirm(`Gửi giải trình công tháng ${name} cho quản lý duyệt?\n\n${lines.join('\n')}`)) return;
  hacMonthSending = true; drawHacSelfTable(); drawHacSelfSendBar(); // khoá ô nhập trong lúc gửi
  const { sent: leaveSent, failed: leaveFail } = leaves.length ? await sendHacLeaveJobs(leaves) : { sent: 0, failed: [] };
  try {
    const r = drafts.length > leaves.length ? await hacBoardApi('/explain-month', 'POST', { month: d.month }) : { sent: [], failed: [], held: [] }, bad = [...leaveFail, ...r.failed, ...(r.held || [])], said = [r.sent.length && `Đã gửi giải trình ${r.sent.length} ngày, chờ ${r.waitingFor || 'duyệt'}`, leaveSent && `Đã gửi phần nghỉ ${leaveSent} ngày`].filter(Boolean);
    if (said.length) showApprovalToast(`✅ ${said.join('. ')}.`); else if (!bad.length) showApprovalToast('Các ngày đã điền không còn cần giải trình.');
    if (bad.length) alert(`⛔ ${bad.length} ngày chưa gửi được, phần đã điền vẫn giữ:\n${bad.map(x => `- ${formatDateVN(x.workDate)}: ${x.error}`).join('\n')}`);
  } catch (err) { alert(`⛔ ${err.message}${leaveSent ? `\nĐã gửi được phần nghỉ ${leaveSent} ngày.` : ''}`); } finally { hacMonthSending = false; }
  if (leaveSent) { await initDatabase(currentUser); renderHacSelfView(); }
  await loadHacSelfBoard();
}
async function clearHacDraft(workDate) {
  if (!confirm(`Bỏ nội dung đã điền của ngày ${formatDateVN(workDate)}?`)) return;
  await dropHacInline(workDate);
  try { await hacBoardApi('/explain-draft', 'POST', { workDate, clear: true }); } catch (err) { alert('⛔ ' + err.message); }
  await loadHacSelfBoard();
}
let hacExplainRow = null;
const HAC_EXPLAIN_TIMES = [['timeIn', 'hacExplainTimeIn'], ['timeOut', 'hacExplainTimeOut'], ['timeIn2', 'hacExplainTimeIn2'], ['timeOut2', 'hacExplainTimeOut2']];
function openHacExplainModal(workDate) {
  const r = hacSelfRows.find(x => x.workDate === workDate);
  if (!r) return;
  hacExplainRow = r; const filled = r.draft || r.oldDraft || r.explain, live = r.explain?.status === 'PENDING', asked = live && hacInfoOpen(r.explain);
  const types = hacExplainTypesOf(r);
  const typeEl = document.getElementById('hacExplainType');
  typeEl.innerHTML = types.map(t => `<option value="${t}">${HAC_EXPLAIN_TYPES[t]}</option>`).join('');
  if (filled && types.includes(filled.type)) typeEl.value = filled.type;
  document.getElementById('hacExplainSubmit').textContent = asked ? '📨 Gửi Bổ Sung' : live ? '📨 Gửi Lại' : '💾 Lưu';
  document.getElementById('hacExplainNote').textContent = live ? 'Ngày này đã gửi, bấm nút thì gửi thẳng tới người duyệt.' : 'Lưu xong chưa gửi đi. Điền đủ các ngày rồi bấm Gửi Duyệt.';
  document.getElementById('hacExplainTitle').textContent = `✍️ Giải Trình Công — ${hacDayLabel(workDate)}`;
  document.getElementById('hacExplainInfo').innerHTML = `<div>${escapeHtml(r.shift)}. Giờ đến <b>${r.in || 'chưa có'}</b>, giờ về <b>${r.out || 'chưa có'}</b></div><div>${hacStatusChip(r)}</div>`;
  // Ca gãy chấm 4 lần: thêm cặp ô buổi 2.
  const split = r.slots.length === 2;
  document.getElementById('hacExplainSlot2').classList.toggle('hidden', !split);
  document.getElementById('hacExplainSlot1Label').classList.toggle('hidden', !split);
  HAC_EXPLAIN_TIMES.forEach(([key, id], i) => { const slot = r.slots[i < 2 ? 0 : 1]; document.getElementById(id).value = filled?.[key] || slot?.[i % 2 ? 'out' : 'in'] || ''; });
  document.getElementById('hacExplainReason').value = filled?.reason || '';
  if (r.autoText) document.getElementById('hacExplainInfo').innerHTML += `<div class="text-blue-700">${escapeHtml(r.autoText)}</div>`;
  onHacExplainTypeChange();
  document.getElementById('hacExplainModal').classList.remove('hidden');
}
function onHacExplainTypeChange() {
  const type = document.getElementById('hacExplainType').value;
  document.getElementById('hacExplainTimes').classList.toggle('hidden', type !== 'FORGOT');
  HAC_EXPLAIN_TIMES.forEach(([, id], i) => { document.getElementById(id).required = type === 'FORGOT' && (i < 2 || hacExplainRow.slots.length === 2); });
  document.getElementById('hacExplainHint').textContent = HAC_EXPLAIN_HINTS[type] || 'Được duyệt thì chỉ ghi nhận lý do.';
}
function closeHacExplainModal() { document.getElementById('hacExplainModal').classList.add('hidden'); }
async function submitHacExplain(e) {
  e.preventDefault();
  const type = document.getElementById('hacExplainType').value;
  const val = (id) => document.getElementById(id).value, live = hacExplainRow.explain?.status === 'PENDING', btn = document.getElementById('hacExplainSubmit'); if (btn.disabled) return; btn.disabled = true;
  try {
    await hacBoardApi(live ? '/explain' : '/explain-draft', 'POST', { workDate: hacExplainRow.workDate, type, reason: val('hacExplainReason'), ...(type === 'FORGOT' ? Object.fromEntries(HAC_EXPLAIN_TIMES.map(([key, id]) => [key, val(id)])) : {}) });
  } catch (err) { alert('⛔ ' + err.message); return; } finally { btn.disabled = false; }
  closeHacExplainModal();
  showApprovalToast(live ? '✅ Đã gửi, chờ duyệt.' : '💾 Đã lưu, chưa gửi. Bấm Gửi Duyệt khi điền xong.');
  await loadHacSelfBoard();
}

// ----- Đăng ký trước đi muộn, về sớm (v33.10) -----
let hacPlans = null; // { rows, today, maxDay }
async function loadHacPlans() {
  const empty = document.getElementById('hacPlanEmpty'); try { hacPlans = await hacBoardApi('/plans'); } catch (err) { empty.textContent = `⛔ ${err.message}`; return; }
  empty.textContent = hacPlans.rows.length ? '' : 'Chưa có đăng ký nào trong 60 ngày qua và 31 ngày tới.';
  document.getElementById('hacPlanBody').innerHTML = hacPlans.rows.map(r => { const e = r.explain, chip = { PENDING: ['x', '⏳ Chờ duyệt'], APPROVED: ['g', '✅ Đã duyệt'], REJECTED: ['r', '⛔ Từ chối'] }[e.status]; return `<tr class="border-b hover:bg-gray-50 align-top"><td class="p-2 whitespace-nowrap">${hacDayLabel(r.workDate)}</td><td class="p-2 font-semibold">${escapeHtml(hacPlanText(e.plan))}</td><td class="p-2">${escapeHtml(e.reason)}${e.status === 'REJECTED' ? `<div class="text-red-700">${escapeHtml(e.decidedByName || '')} từ chối: ${escapeHtml(e.rejectReason || '')}</div>` : ''}</td><td class="p-2">${hacChip(...chip)}${hacStepText(r)}</td><td class="p-2 whitespace-nowrap space-x-1">${r.canChange ? `<button type="button" data-op="openHacPlan" data-arg0="'${r.workDate}'" class="bg-white border px-2 py-1 rounded text-[11px] font-bold hover:bg-gray-50">✏️ Sửa</button>${!r.canCancel ? '' : `<button type="button" data-op="cancelHacPlan" data-arg0="'${r.workDate}'" class="bg-red-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-red-700">Huỷ</button>`}` : ''}</td></tr>`; }).join('');
}
function openHacPlan(workDate) {
  const r = workDate ? hacPlans?.rows.find(x => x.workDate === workDate && x.canChange) : null, set = (id, v) => { document.getElementById(id).value = v; }, day = document.getElementById('hacPlanDate');
  day.min = hacPlans?.today || ''; day.max = hacPlans?.maxDay || ''; day.disabled = !!r; set('hacPlanDate', r?.workDate || hacPlans?.today || ''); set('hacPlanIn', r?.explain.plan.in || ''); set('hacPlanOut', r?.explain.plan.out || ''); set('hacPlanReason', r?.explain.reason || '');
  document.getElementById('hacPlanTitle').textContent = r ? '✏️ Sửa Đăng Ký Đi Muộn, Về Sớm' : '⏰ Đăng Ký Đi Muộn, Về Sớm'; document.getElementById('hacPlanMsg').textContent = r?.explain.status === 'APPROVED' ? 'Đăng ký này đã duyệt, sửa thì phải duyệt lại.' : ''; document.getElementById('hacPlanModal').classList.remove('hidden');
}
function closeHacPlan() { document.getElementById('hacPlanModal').classList.add('hidden'); }
async function submitHacPlan(e) {
  e.preventDefault(); const btn = document.getElementById('hacPlanSubmit'), msg = document.getElementById('hacPlanMsg'), val = (id) => document.getElementById(id).value; if (btn.disabled) return; if (!val('hacPlanIn') && !val('hacPlanOut')) { msg.textContent = '⛔ Vui lòng nhập giờ sẽ đến hoặc giờ sẽ về.'; return; }
  btn.disabled = true; try { const d = await hacBoardApi('/plan', 'POST', { workDate: val('hacPlanDate'), arrive: val('hacPlanIn'), leave: val('hacPlanOut'), reason: val('hacPlanReason') }); closeHacPlan(); showApprovalToast(`✅ Đã gửi đăng ký, chờ ${d.waitingFor || 'duyệt'}.`); await Promise.all([loadHacPlans(), loadHacSelfBoard()]); } catch (err) { msg.textContent = `⛔ ${err.message}`; } finally { btn.disabled = false; }
}
async function cancelHacPlan(workDate) { if (!confirm(`Huỷ đăng ký ngày ${formatDateVN(workDate)}?`)) return; try { const d = await hacBoardApi('/plan/cancel', 'POST', { workDate }); showApprovalToast(d.kept ? `Đã huỷ thay đổi. Đăng ký đã duyệt trước đó vẫn còn: ${d.kept}.` : 'Đã huỷ đăng ký.'); } catch (err) { alert('⛔ ' + err.message); } await Promise.all([loadHacPlans(), loadHacSelfBoard()]); }

// ----- Duyệt giải trình -----
// Ô tìm và lọc của các danh sách theo nhân viên (listFind..., core.js). Chỉ ẩn bớt dòng; ngày đã tích của người đang bị ẩn vẫn giữ nhưng chưa gửi đi đâu.
const HAC_FIND = { text: (r) => `${r.name} ${r.employeeCode}`, dept: (r) => r.dept, id: (r) => r.employeeCode }, HAC_NO_MATCH = 'Không có nhân viên nào khớp với nội dung đang lọc.';
async function loadHacPendingExplains() {
  const emptyEl = document.getElementById('hacExplainEmpty');
  let rows;
  try { const d = await hacBoardApi('/pending'); rows = [...d.rows, ...(d.leaves || []).map(hacLeaveAsRow)]; } catch (err) { listFindHide('hacExplain'); emptyEl.textContent = `⛔ ${err.message}`; return; }
  hacPendingExplains = rows; const live = new Set(rows.map(hacDecisionKey)); hacTicks.forEach(k => { if (!live.has(k)) hacTicks.delete(k); }); hacNotes.forEach((v, k) => { if (!live.has(k)) hacNotes.delete(k); });
  if (hacApproveOpen && !hacGroupOf(hacApproveOpen)) { hacApproveOpen = ''; hacApproveMonth = null; }
  renderHacPendingExplains(); if (hacApproveOpen) await loadHacApproveMonth();
}
// Phiếu giải trình gom theo nhân viên và tháng (v33.29). Đăng ký đi muộn, về sớm vẫn duyệt từng ngày vì phải xong trước ngày đó.
// Người duyệt mở bảng công cả tháng của từng người, tích từng ngày hoặc chọn tất cả rồi Phê Duyệt / Yêu Cầu Bổ Sung / Từ Chối (v33.48).
let hacDeciding = '', hacApproveOpen = '', hacApproveMonth = null, hacTicks = new Set(), hacNotes = new Map(); // khoá kèm lúc gửi: nhân viên sửa lại thì phải tích lại
const hacDecisionKey = (r) => `${r.employeeCode}|${r.workDate}|${r.explain.sentAt}`;
function hacExplainGroups(rows) {
  const by = new Map(); for (const r of rows) if (!r.explain.plan) { const k = `${r.employeeCode}|${r.workDate.slice(0, 7)}`; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return [...by].map(([key, list]) => ({ key, rows: list.sort((a, b) => a.workDate.localeCompare(b.workDate)) }));
}
const hacGroupOf = (key) => hacExplainGroups((hacPendingExplains || []).filter(hacIsMyTurn)).find(g => g.key === key);
function hacGroupHTML(g) {
  const f = g.rows[0], unit = hacUnitOf(g.rows), month = f.workDate.slice(0, 7).split('-').reverse().join('/'), sub = hacAllSubstitute(g), open = hacApproveOpen === g.key;
  return `<div class="hac-approve border rounded-lg bg-white" data-group="${escapeHtml(g.key)}"><div class="flex flex-wrap items-center justify-between gap-2 p-3"><div><b class="text-sm text-slate-900">${escapeHtml(f.name)}: bảng công tháng ${month}</b><div class="text-xs text-slate-700"><span class="font-mono">${escapeHtml(f.employeeCode)}</span>, ${escapeHtml(f.dept)}</div></div>
    <div class="flex flex-wrap items-center gap-2">${hacChip('a', sub ? `Duyệt thay quản lý: ${g.rows.length} ${unit}` : `${g.rows.length} ${unit} chờ bạn duyệt`)}<button type="button" data-op="toggleHacApprove" data-arg0="${escapeHtml(g.key)}" aria-expanded="${open}" class="${open ? 'bg-white border text-gray-800 hover:bg-gray-50' : 'bg-teal-600 text-white hover:bg-teal-700'} px-3 py-1.5 rounded text-xs font-bold">${open ? '▲ Thu Gọn' : '📂 Mở Bảng Công'}</button></div></div>${open ? hacApproveTable(g) : ''}</div>`;
}
function hacApproveTable(g) {
  const m = hacApproveMonth?.key === g.key ? hacApproveMonth : null; if (!m || m.error) return `<p class="p-3 border-t text-xs ${m ? 'text-red-800 font-semibold' : 'text-gray-600'}">${m ? `⛔ ${escapeHtml(m.error)}` : '⏳ Đang tải bảng công...'}</p>`;
  const unit = hacUnitOf(g.rows), mine = new Map(g.rows.filter(r => !r.isLeave).map(r => [r.workDate, r])), offs = g.rows.filter(r => r.isLeave), free = g.rows.filter(r => !hacInfoOpen(r.explain)), picked = g.rows.filter(r => hacTicks.has(hacDecisionKey(r))), busy = hacDeciding === g.key, key = escapeHtml(g.key), all = free.length > 0 && free.every(r => hacTicks.has(hacDecisionKey(r)));
  const btn = (action, text, cls) => `<button type="button" data-op="decideHacMonth" data-arg0="${key}" data-arg1="${action}" ${busy || !picked.length ? 'disabled' : ''} class="${cls} px-3 py-2 rounded text-xs font-bold disabled:bg-gray-300 disabled:text-gray-600 disabled:border-gray-300">${text}${picked.length ? ` (${picked.length})` : ''}</button>`;
  const tick = (r) => { const on = hacTicks.has(hacDecisionKey(r)); return `<label class="inline-flex items-center gap-1.5 font-bold cursor-pointer ${on ? 'text-teal-800' : 'text-slate-700'}"><input type="checkbox" data-op-change="tickHacDay" data-arg0="${key}" data-arg1="'${hacTok(r)}'" ${on ? 'checked' : ''} ${busy ? 'disabled' : ''} aria-label="Chọn ${r.isLeave ? `đơn ${escapeHtml(r.label)} ` : ''}ngày ${formatDateVN(r.workDate)}" class="w-5 h-5 accent-teal-700">${on ? '✅ Xác nhận' : 'Chọn'}</label>`; };
  const note = (r) => `<input type="text" maxlength="300" value="${escapeHtml(hacNotes.get(hacDecisionKey(r)) || '')}" placeholder="Ghi ý kiến" data-op-input="noteHacDay" data-arg0="${key}" data-arg1="'${hacTok(r)}'" data-arg-value="2" ${busy ? 'disabled' : ''} aria-label="Ý kiến ${r.isLeave ? 'đơn nghỉ ' : ''}ngày ${formatDateVN(r.workDate)}" class="w-full min-w-[96px] border rounded px-2 py-1.5 bg-white">`, stack = (list) => list.map(x => `<div class="${list.length > 1 ? 'mb-2' : ''}">${x}</div>`).join('');
  return `${hacBalanceLine(m)}<label class="md:hidden flex items-center gap-2 px-3 pb-2 text-sm font-bold"><input type="checkbox" data-op-change="tickHacAll" data-arg0="${key}" ${all ? 'checked' : ''} ${busy || !free.length ? 'disabled' : ''} class="w-5 h-5 accent-teal-700">Chọn tất cả ${free.length} ${unit}</label>
    <div class="hac-grid overflow-x-auto"><table class="w-full text-xs hws-cards"><thead><tr class="border-b bg-gray-50"><th class="p-2 text-left">Ngày</th><th class="p-2 text-left">Ca</th><th class="p-2 text-left">Giờ Đến</th><th class="p-2 text-left">Giờ Về</th><th class="p-2 text-left">Đi Muộn</th><th class="p-2 text-left">Về Sớm</th><th class="p-2 text-left">Tình Trạng</th><th class="p-2 text-left">Lý Do</th><th class="p-2 text-left">Nghỉ Từ – Đến</th><th class="p-2 text-left">Số Giờ Nghỉ</th><th class="p-2 text-left">Giải Thích Chi Tiết</th><th class="p-2 text-left"><label class="inline-flex items-center gap-1.5 cursor-pointer"><input type="checkbox" data-op-change="tickHacAll" data-arg0="${key}" ${all ? 'checked' : ''} ${busy || !free.length ? 'disabled' : ''} aria-label="Chọn tất cả các ngày chờ duyệt" class="w-5 h-5 accent-teal-500">Phê Duyệt</label></th><th class="p-2 text-left">Ý Kiến Của Quản Lý</th></tr></thead><tbody>${m.rows.map(row => {
    // Một ngày có thể vừa có giải trình vừa có đơn nghỉ (hoặc hai đơn nghỉ theo giờ): mỗi mục một ô tích riêng.
    const r = mine.get(row.workDate), own = offs.filter(l => l.fromDate === row.workDate), more = offs.filter(l => l.fromDate < row.workDate && l.toDate >= row.workDate), its = [...(r ? [r] : []), ...own], x = r || row, on = its.length && its.every(i => hacTicks.has(hacDecisionKey(i))), off = !its.length && row.blank, some = its.length || more.length;
    return `<tr data-day="${row.workDate}" ${its.length ? 'data-wait' : ''} class="border-b ${on ? 'bg-teal-100' : some ? 'bg-amber-50' : row.blank ? `${hacDayOff(row) ? 'bg-slate-200' : 'bg-slate-50'} text-slate-600` : ''} ${some ? '' : 'hws-mini'}"><td class="p-2 whitespace-nowrap">${hacDayLabel(row.workDate)}</td><td class="p-2" data-label="Ca">${escapeHtml(row.shift)}</td><td class="p-2 hac-time" data-label="Giờ Đến">${x.in || '—'}</td><td class="p-2 hac-time" data-label="Giờ Về">${x.out || '—'}</td>${hacLateEarlyCells(x)}<td class="p-2" data-label="Tình Trạng">${off ? escapeHtml(row.statusText) : hacStatusBrief(x)}</td>
      <td class="p-2 ${hacReasonText(x) || own.length || more.length ? '' : 'hws-none'}" data-label="Lý Do">${hacReasonText(x)}${stack([...own, ...more].map(l => `<b>${escapeHtml(l.label)}</b>`))}</td><td class="p-2 ${own.length || more.length ? '' : 'hws-none'}" data-label="Nghỉ Từ – Đến">${stack([...own.map(hacReqSpan), ...more.map(l => `Cùng đơn từ ${hacShortDay(l.fromDate)}`)])}</td><td class="p-2 ${own.length ? '' : 'hws-none'}" data-label="Số Giờ Nghỉ">${stack(own.map(l => `${hacHoursDays(hacReqHours(l, m.hoursPerDay), l.daysCount)}<div class="text-slate-700">${hacCharge(l.leaveType)}</div>`))}</td>
      <td class="p-2 ${its.length || x.explain || x.autoText ? '' : 'hws-none'}" data-label="Giải Thích Chi Tiết">${r || (x.result !== 'NEED' && !own.length && !more.length) ? hacExplainText(x, true) : ''}${r ? hacStepText(r) : ''}${stack(own.map(l => `${escapeHtml(l.reason || '')}${hacStepText(l)}`))}${!hacAllSubstitute(g) && its.some(i => i.myAction === 'SUBSTITUTE') ? `<div>${hacChip('a', 'Duyệt thay quản lý')}</div>` : ''}</td>
      <td class="p-2 whitespace-nowrap ${its.length || HAC_RESULT_CHIPS[x.result] ? '' : 'hws-none'}" data-label="Phê Duyệt">${its.length ? stack(its.map(tick)) : x.result === 'NEED' ? hacChip('r', 'Chưa gửi') : hacResultChip(x)}</td>
      <td class="p-2 ${its.length ? '' : 'hws-none'}">${stack(its.map(note))}</td></tr>`; }).join('')}</tbody></table></div>
    <div class="hac-approve-bar flex flex-wrap items-center justify-between gap-2 p-3 bg-white border-t-2 border-teal-600 rounded-b-lg"><span class="text-xs font-semibold text-slate-800" data-sum>${busy ? '⏳ Đang xử lý...' : picked.length ? `Đã chọn ${picked.length}/${g.rows.length} ${unit}: ${picked.slice(0, 10).map(r => formatDateVN(r.workDate).slice(0, 5)).join(', ')}${picked.length > 10 ? '...' : ''}${hacPickedSum(picked, m.hoursPerDay) ? `<br>Tổng đang chọn: ${hacPickedSum(picked, m.hoursPerDay)}.` : ''}` : 'Tích từng ngày hoặc tích ô Phê Duyệt ở đầu cột để chọn tất cả.'}</span>
      <div class="flex flex-wrap gap-2">${btn('REJECT', '⛔ Từ Chối', 'bg-red-600 text-white hover:bg-red-700')}${btn('ASK', '📝 Yêu Cầu Bổ Sung', 'bg-white border border-amber-600 text-amber-900 hover:bg-amber-50')}${btn('APPROVE', '✅ Phê Duyệt', 'bg-teal-600 text-white hover:bg-teal-700')}</div></div>`;
}
const hacAllSubstitute = (g) => g.rows.every(r => r.myAction === 'SUBSTITUTE');
async function toggleHacApprove(key) {
  if (hacDeciding) return; hacApproveOpen = hacApproveOpen === key ? '' : key; hacApproveMonth = null; renderHacPendingExplains(); if (hacApproveOpen) await loadHacApproveMonth();
}
async function loadHacApproveMonth() {
  const key = hacApproveOpen, [code, month] = key.split('|'); let m;
  try { m = { key, ...await hacBoardApi(`/pending-month?employeeCode=${encodeURIComponent(code)}&month=${month}`) }; } catch (err) { m = { key, error: err.message }; }
  if (hacApproveOpen === key) { hacApproveMonth = m; renderHacPendingExplains(); }
}
const hacWaitRow = (key, tok) => hacGroupOf(key)?.rows.find(r => hacTok(r) === tok); // ngày của giải trình, hoặc L + mã đơn nghỉ
function redrawHacApprove(focus) { renderHacPendingExplains(); if (focus) document.querySelector(`#hacExplainMonths ${focus}`)?.focus({ preventScroll: true }); }
function tickHacDay(key, day) { const r = hacWaitRow(key, day); if (!r) return; const k = hacDecisionKey(r); if (!hacTicks.delete(k)) hacTicks.add(k); redrawHacApprove(`input[data-op-change=tickHacDay][data-arg1="'${day}'"]`); }
// Chọn tất cả: bỏ qua ngày đang chờ nhân viên bổ sung, muốn duyệt ngày đó thì tích riêng.
function tickHacAll(key) {
  const g = hacGroupOf(key); if (!g) return; const free = g.rows.filter(r => !hacInfoOpen(r.explain)).map(hacDecisionKey), all = free.every(k => hacTicks.has(k)); free.forEach(k => (all ? hacTicks.delete(k) : hacTicks.add(k))); redrawHacApprove('thead input[type=checkbox]');
}
function noteHacDay(key, day, value) { const r = hacWaitRow(key, day); if (r) hacNotes.set(hacDecisionKey(r), value); }
async function decideHacMonth(key, action) {
  const g = hacGroupOf(key); if (!g || hacDeciding) return; const items = g.rows.filter(r => hacTicks.has(hacDecisionKey(r))).map(r => ({ r, action, reason: (hacNotes.get(hacDecisionKey(r)) || '').trim() })); if (!items.length) return;
  const asked = action === 'ASK' && items.find(x => hacInfoOpen(x.r.explain)); if (asked) return alert(`⛔ Ngày ${formatDateVN(asked.r.workDate)} đang chờ nhân viên bổ sung rồi, vui lòng bỏ chọn ngày này.`);
  const blank = action === 'APPROVE' ? [] : items.filter(x => !x.reason);
  if (blank.length) {
    const days = blank.map(x => formatDateVN(x.r.workDate).slice(0, 5)).join(', '), text = prompt(`${action === 'ASK' ? 'Cần nhân viên bổ sung gì' : 'Lý do từ chối'}? Dùng cho ${blank.length} ${hacUnitOf(blank.map(x => x.r))} chưa ghi ý kiến: ${days}`); if (text === null) return;
    if (!text.trim()) return alert(`⛔ Vui lòng nhập ${action === 'ASK' ? 'nội dung cần bổ sung' : 'lý do từ chối'}.`); blank.forEach(x => { x.reason = text; });
  }
  await sendHacMonthDecision(key, items);
}
async function sendHacMonthDecision(key, items) {
  if (!items.length || (items.some(x => x.action === 'APPROVE') && !(await approvalAuthReady()))) return; hacDeciding = key; renderHacPendingExplains();
  try {
    const d = await hacBoardApi('/decide-month', 'POST', { employeeCode: items[0].r.employeeCode, items: items.map(x => ({ ...(x.r.isLeave ? { leaveId: x.r.id, seen: x.r.seen } : { workDate: x.r.workDate, sentAt: x.r.explain.sentAt }), action: x.action, reason: x.reason.trim() })) });
    const unit = hacUnitOf(items.map(x => x.r)), bad = new Set(d.failed.map(x => (x.leaveId ? `L${x.leaveId}` : x.workDate))); items.forEach(x => { if (!bad.has(hacTok(x.r))) { hacTicks.delete(hacDecisionKey(x.r)); hacNotes.delete(hacDecisionKey(x.r)); } });
    const parts = [[d.approved, 'đã duyệt'], [d.next, 'đã duyệt, chuyển bước sau'], [d.asked, 'yêu cầu bổ sung'], [d.rejected, 'từ chối']].filter(([n]) => n).map(([n, t]) => `${n} ${unit} ${t}`); if (parts.length) showApprovalToast(`✅ ${parts.join(', ')}.`);
    if (d.failed.length) alert(`⛔ ${d.failed.length} ${unit} chưa xử lý được:\n${d.failed.map(x => `- ${x.workDate ? formatDateVN(x.workDate) : 'Đơn nghỉ'}: ${x.error}`).join('\n')}`);
    const offs = items.filter(x => x.r.isLeave && !bad.has(hacTok(x.r))); // đơn nghỉ: cập nhật tab Đơn Nghỉ Phép, báo người duyệt bước sau
    if (offs.length) { await initDatabase(currentUser); renderHacApproveView(); const ids = new Set(offs.filter(x => x.action === 'APPROVE').map(x => x.r.id)); emailHacLeaveBulk((DB.leaveRequests || []).filter(l => ids.has(l.id) && l.status === 'PENDING')); }
  } catch (err) { alert('⛔ ' + err.message); } finally { hacDeciding = ''; }
  await loadHacPendingExplains();
}
function renderHacPendingExplains() {
  const emptyEl = document.getElementById('hacExplainEmpty'), all = hacPendingExplains || [], turn = all.filter(hacIsMyTurn), shown = listFindFilter('hacExplain', turn, { ...HAC_FIND, draw: renderHacPendingExplains }), rows = shown.filter(r => r.explain.plan), groups = hacExplainGroups(shown); listFindSync('hacExplain');
  const box = document.querySelector('#hacExplainMonths .hac-grid'), seen = box && [box.scrollLeft, box.scrollTop]; // tích một ngày thì bảng đứng yên chỗ đang xem
  document.getElementById('hacExplainMonths').innerHTML = groups.map(hacGroupHTML).join(''); if (seen) document.querySelector('#hacExplainMonths .hac-grid')?.scrollTo(...seen); hacFitGrid(); document.getElementById('hacPlanPendingWrap').classList.toggle('hidden', !rows.length);
  emptyEl.textContent = shown.length ? '' : turn.length ? HAC_NO_MATCH : 'Không có giải trình hoặc đăng ký đi muộn, về sớm nào đang chờ bạn duyệt.';
  document.getElementById('hacExplainBody').innerHTML = rows.map(r => { const i = all.indexOf(r); return `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-2"><b class="font-mono">${escapeHtml(r.employeeCode)}</b> ${escapeHtml(r.name)}<br><span class="text-gray-500">${escapeHtml(r.dept)}</span></td>
      <td class="p-2 whitespace-nowrap">${hacDayLabel(r.workDate)}</td><td class="p-2">${escapeHtml(r.shift)}</td><td class="p-2 whitespace-nowrap">${r.in || '—'} – ${r.out || '—'}</td>
      <td class="p-2">${hacStatusChip(r)}</td><td class="p-2">${hacExplainText(r)}</td><td class="p-2">${hacStepText(r, true)}</td>
      <td class="p-2 whitespace-nowrap space-x-1">
        <button type="button" data-op="decideHacExplain" data-arg0="${i}" data-arg1="true" class="bg-teal-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-teal-700">${hacApproveLabel(r)}</button>
        ${hacInfoBtn('EXPLAIN', i, r.explain)}
        <button type="button" data-op="decideHacExplain" data-arg0="${i}" data-arg1="false" class="bg-red-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-red-700">⛔ Từ Chối</button>
      </td>
    </tr>`; }).join('');
  if (activeHrAttendanceView === 'APPROVE') renderPaneBar('hrApprove');
}
async function decideHacExplain(index, approve) {
  const r = hacPendingExplains[Number(index)];
  const ok = approve === true || approve === 'true';
  let reason = '';
  if (!ok) {
    reason = prompt('Lý do từ chối:');
    if (reason === null) return;
    if (!reason.trim()) return alert('⛔ Vui lòng nhập lý do từ chối.');
  }
  if (ok && !(await approvalAuthReady())) return;
  try {
    const d = await hacBoardApi('/decide', 'POST', { employeeCode: r.employeeCode, workDate: r.workDate, sentAt: r.explain.sentAt, approve: ok, reason });
    showApprovalToast(ok ? (d.nextStep ? '✅ Đã duyệt, giải trình chuyển sang bước sau.' : '✅ Đã duyệt giải trình.') : 'Đã từ chối giải trình.');
  } catch (err) { alert('⛔ ' + err.message); }
  await loadHacPendingExplains();
}

// ----- Bảng công toàn công ty -----
let hacBoardRows = [], hacBoardAt = 0, hacBoardPage = 1, hacBoardSeq = 0;
function initHacBoardFilters() {
  const from = document.getElementById('hacMgrFrom'), to = document.getElementById('hacMgrTo');
  if (from.value && to.value) return;
  const now = new Date();
  to.value = hacLocalDay(now);
  now.setDate(now.getDate() - 6);
  from.value = hacLocalDay(now);
}
function hacBoardQuery() {
  const val = (id) => encodeURIComponent(document.getElementById(id).value.trim());
  return `?from=${val('hacMgrFrom')}&to=${val('hacMgrTo')}&dept=${val('hacMgrDept')}&status=${val('hacMgrStatus')}&q=${val('hacMgrFilterEmployeeCode')}`;
}
function reloadHacBoard() { hacBoardPage = 1; return loadHacBoard(); }
function gotoHacBoardPage(page) { hacBoardPage = Number(page); return loadHacBoard(true); }
async function loadHacBoard(cached) {
  const seq = ++hacBoardSeq;
  const emptyEl = document.getElementById('hacMgrAttendanceEmpty'), body = document.getElementById('hacMgrAttendanceBody');
  emptyEl.textContent = '⏳ Đang tải...';
  let data;
  try { data = await hacBoardApi(`${hacBoardQuery()}&page=${hacBoardPage}${cached === true ? `&cached=${hacBoardAt}` : ''}`); } catch (err) {
    if (seq === hacBoardSeq) { body.innerHTML = ''; hacBoardRows = []; emptyEl.textContent = `⛔ ${err.message}`; document.getElementById('hacMgrPager').innerHTML = ''; }
    return;
  }
  if (seq !== hacBoardSeq) return;
  hacBoardRows = data.rows; hacBoardAt = data.boardAt;
  hacBoardPage = data.page;
  const deptEl = document.getElementById('hacMgrDept'), dept = deptEl.value;
  deptEl.innerHTML = '<option value="">-- Tất cả --</option>' + data.depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
  deptEl.value = dept;
  const s = data.summary;
  document.getElementById('hacMgrSummary').innerHTML = hacStat('bg-green-50', 'Đủ công', s.ok) + hacStat('bg-blue-50', 'Nghỉ có đơn, công tác', s.leave) + hacStat('bg-amber-50', 'Đi muộn, về sớm', s.lateEarly) + hacStat('bg-red-50', 'Vắng chưa có đơn', s.absent) + hacStat('bg-gray-50', 'Giải trình chờ duyệt', s.pending);
  emptyEl.textContent = data.rows.length ? '' : 'Không có dòng nào khớp.';
  body.innerHTML = data.rows.map(r => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-2"><b class="font-mono">${escapeHtml(r.employeeCode)}</b> ${escapeHtml(r.name)}</td>
      <td class="p-2">${escapeHtml(r.dept)}${r.place && r.place !== r.dept ? `<br><span class="text-gray-500">📍 ${escapeHtml(r.place)}</span>` : ''}</td>
      <td class="p-2 whitespace-nowrap">${hacDayLabel(r.workDate)}</td><td class="p-2">${escapeHtml(r.shift)}</td><td class="p-2">${r.in || '—'}</td><td class="p-2">${r.out || '—'}</td>
      <td class="p-2">${hacStatusChip(r)}</td><td class="p-2">${hacExplainText(r)}</td><td class="p-2">${hacResultChip(r)}</td>
      <td class="p-2">${r.id ? `<button type="button" data-op="openHacEditAttendanceModal" data-arg0="${r.id}" class="bg-slate-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-slate-700">Sửa</button>` : ''}</td>
    </tr>`).join('');
  const nav = (page, label, on) => `<button type="button" data-op="gotoHacBoardPage" data-arg0="${page}" ${on ? '' : 'disabled'} class="border rounded px-2 py-1 bg-white font-bold">${label}</button>`;
  document.getElementById('hacMgrPager').innerHTML = `<span>${data.total} dòng${data.lastOkAt ? `. Máy chấm công lấy lúc ${new Date(data.lastOkAt).toLocaleString('vi-VN')}` : ''}</span>${data.pages > 1 ? `<span class="flex items-center gap-2">${nav(data.page - 1, '‹ Trước', data.page > 1)} Trang ${data.page}/${data.pages} ${nav(data.page + 1, 'Sau ›', data.page < data.pages)}</span>` : ''}`;
}
async function exportHacBoardExcel() {
  await downloadFileFromServerGet(`/api/attendance-board${hacBoardQuery()}&format=xlsx`, `BangCong_${document.getElementById('hacMgrFrom').value}_${document.getElementById('hacMgrTo').value}.xlsx`);
}

// ----- Lượt chấm công gốc -----
let hacPunchPage = 1, hacPunchSeq = 0;
function initHacPunchFilters() {
  const from = document.getElementById('hacPunchFrom'), to = document.getElementById('hacPunchTo');
  if (from.value && to.value) return;
  const now = new Date();
  to.value = hacLocalDay(now);
  now.setDate(now.getDate() - 6);
  from.value = hacLocalDay(now);
}
function hacPunchQuery() {
  const val = (id) => document.getElementById(id).value.trim();
  return new URLSearchParams({ from: val('hacPunchFrom'), to: val('hacPunchTo'), place: val('hacPunchPlace'), q: val('hacPunchQ'), unmatched: document.getElementById('hacPunchUnmatched').checked ? '1' : '' });
}
function reloadHacPunches() { hacPunchPage = 1; return loadHacPunches(); }
function gotoHacPunchPage(page) { hacPunchPage = Number(page); return loadHacPunches(); }
async function loadHacPunches() {
  const seq = ++hacPunchSeq, body = document.getElementById('hacPunchBody'), emptyEl = document.getElementById('hacPunchEmpty'), pager = document.getElementById('hacPunchPager');
  emptyEl.textContent = '⏳ Đang tải...';
  let data;
  try { data = await hacBoardApi(`/punches?${hacPunchQuery()}&page=${hacPunchPage}`); } catch (err) {
    if (seq === hacPunchSeq) { body.innerHTML = ''; pager.innerHTML = ''; emptyEl.textContent = `⛔ ${err.message}`; }
    return;
  }
  if (seq !== hacPunchSeq) return;
  const placeEl = document.getElementById('hacPunchPlace'), keep = placeEl.value;
  placeEl.innerHTML = '<option value="">-- Tất cả --</option>' + data.places.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
  placeEl.value = keep;
  emptyEl.textContent = data.rows.length ? '' : 'Không có lượt chấm nào khớp.';
  body.innerHTML = data.rows.map(r => `<tr class="border-b hover:bg-gray-50"><td class="p-2 whitespace-nowrap">${escapeHtml(r.day)}</td><td class="p-2 font-mono">${escapeHtml(r.time)}</td>
      <td class="p-2"><b class="font-mono">${escapeHtml(r.employeeCode || '—')}</b> ${escapeHtml(r.name)}</td><td class="p-2">${escapeHtml(r.dept)}</td>
      <td class="p-2"><span class="font-mono text-gray-600">${escapeHtml(r.storeCode || '—')}</span> ${escapeHtml(r.place)}</td><td class="p-2 text-amber-800">${escapeHtml(r.note)}</td></tr>`).join('');
  const nav = (page, label, on) => `<button type="button" data-op="gotoHacPunchPage" data-arg0="${page}" ${on ? '' : 'disabled'} class="border rounded px-2 py-1 bg-white font-bold">${label}</button>`;
  pager.innerHTML = `<span>${data.total.toLocaleString('vi-VN')} lượt chấm</span>${data.pages > 1 ? `<span class="flex items-center gap-2">${nav(data.page - 1, '‹ Trước', data.page > 1)} Trang ${data.page}/${data.pages} ${nav(data.page + 1, 'Sau ›', data.page < data.pages)}</span>` : ''}`;
}
async function exportHacPunches() {
  await downloadFileFromServerGet(`/api/attendance-board/punches?${hacPunchQuery()}&format=xlsx`, `LuotChamCong_${document.getElementById('hacPunchFrom').value}_${document.getElementById('hacPunchTo').value}.xlsx`);
}

// ----- Kết nối máy chấm công -----
const HAC_SRC_FIELDS = { host: 'hacSrcHost', port: 'hacSrcPort', database: 'hacSrcDatabase', user: 'hacSrcUser', view: 'hacSrcView', colStore: 'hacSrcColStore', colEmployee: 'hacSrcColEmployee', colTime: 'hacSrcColTime', colStatus: 'hacSrcColStatus', syncFrom: 'hacSrcSyncFrom', archiveFrom: 'hacSrcArchiveFrom' };
function fillHacSourceForm(cfg) {
  document.getElementById('hacSourceForm').classList.toggle('hidden', !cfg);
  if (!cfg) return;
  Object.entries(HAC_SRC_FIELDS).forEach(([k, id]) => { document.getElementById(id).value = cfg[k] || ''; });
  document.getElementById('hacSrcEnabled').checked = !!cfg.enabled;
  document.getElementById('hacSrcEncrypt').checked = !!cfg.encrypt;
  const pw = document.getElementById('hacSrcPassword');
  pw.value = '';
  pw.placeholder = cfg.hasPassword ? 'Đã lưu, để trống nếu không đổi' : '';
}
async function loadHacSource(keepForm) {
  let data;
  try { data = await hacBoardApi('/source'); } catch (err) { document.getElementById('hacSrcState').textContent = `⛔ ${err.message}`; return; }
  if (keepForm !== true) fillHacSourceForm(data.config);
  const s = data.state, time = (iso) => new Date(iso).toLocaleString('vi-VN');
  document.getElementById('hacSrcState').textContent = [
    s.lastOkAt ? `✅ Lần lấy thành công gần nhất: ${time(s.lastOkAt)}${s.lastResult ? `, ${s.lastResult.days} ngày công, ghi mới hoặc đổi ${s.lastResult.written}${s.lastResult.lockedDays ? `, bỏ qua ${s.lastResult.lockedDays} ngày thuộc kỳ lương đã chốt` : ''}${s.lastResult.errors ? `, lỗi ${s.lastResult.errors}` : ''}` : ''}.` : 'Chưa lấy dữ liệu lần nào.',
    s.lastError ? `⛔ Lượt gần nhất (${time(s.lastRunAt)}) bị lỗi: ${s.lastError}` : ''
  ].filter(Boolean).join(' ');
  const a = data.archive, archiveEl = document.getElementById('hacSrcArchive');
  archiveEl.textContent = !a ? '' : !a.ready ? '⛔ Chưa có bảng lưu lượt chấm gốc: Quản Trị cần chạy schema.sql.'
    : [a.firstDay ? `🧾 Đã lưu lượt chấm gốc từ ${formatDateVN(a.firstDay)} đến ${formatDateVN(a.lastDay)}.` : '🧾 Chưa lưu lượt chấm gốc nào.',
      a.failed ? '⛔ Lượt lưu gần nhất bị lỗi, hệ thống sẽ tự thử lại.' : !a.enabled ? 'Bật Tự động lấy thì hệ thống mới lấy thêm lượt chấm cũ.' : a.target && (!a.cursor || a.cursor > a.target) ? `⏳ Đang lấy dần lượt chấm cũ, lùi về ${formatDateVN(a.target)}.` : ''].filter(Boolean).join(' ');
  document.getElementById('hacSrcUnmatchedWrap').classList.toggle('hidden', !s.unmatched.length);
  document.getElementById('hacSrcUnmatchedTitle').textContent = `⚠️ Lượt chấm công cần kiểm tra (${s.unmatchedTotal})${s.unmatchedTotal > s.unmatched.length ? `, hiện ${s.unmatched.length} dòng mới nhất` : ''}`;
  document.getElementById('hacSrcUnmatchedBody').innerHTML = s.unmatched.map(u => `<tr class="border-b"><td class="p-2 font-mono">${escapeHtml(u.storeCode || '—')}</td><td class="p-2 font-mono">${escapeHtml(u.employeeCode || '—')}</td><td class="p-2">${formatDateVN(u.workDate)}</td><td class="p-2">${escapeHtml(String(u.first || '').slice(11, 16))}</td><td class="p-2">${escapeHtml(u.reason)}</td></tr>`).join('');
}
function readHacSourceForm() {
  const out = Object.fromEntries(Object.entries(HAC_SRC_FIELDS).map(([k, id]) => [k, document.getElementById(id).value.trim()]));
  return { ...out, password: document.getElementById('hacSrcPassword').value, enabled: document.getElementById('hacSrcEnabled').checked, encrypt: document.getElementById('hacSrcEncrypt').checked };
}
function setHacSourceMessage(ok, text) {
  const el = document.getElementById('hacSrcTestResult');
  el.textContent = text;
  el.className = `text-xs font-semibold ${ok ? 'text-green-700' : 'text-red-700'}`;
}
async function testHacSource() {
  setHacSourceMessage(true, '⏳ Đang kết nối...');
  try {
    const r = await hacBoardApi('/source/test', 'POST', readHacSourceForm());
    setHacSourceMessage(true, r.days ? `✅ Đọc được dữ liệu 7 ngày gần nhất: ${r.employees} nhân viên, Mã Điểm: ${r.stores.join(', ') || '(trống)'}, lần chấm mới nhất ${r.last}.` : '✅ Kết nối được, nhưng 7 ngày gần nhất chưa có lượt chấm nào.');
  } catch (err) { setHacSourceMessage(false, `⛔ ${err.message}`); }
}
async function saveHacSource(e) {
  e.preventDefault();
  try {
    fillHacSourceForm((await hacBoardApi('/source', 'PUT', readHacSourceForm())).config);
    setHacSourceMessage(true, '✅ Đã lưu.');
  } catch (err) { setHacSourceMessage(false, `⛔ ${err.message}`); }
}
async function syncHacSourceNow() {
  document.getElementById('hacSrcState').textContent = '⏳ Đang lấy dữ liệu, lần đầu có thể mất vài phút...';
  let message = '';
  try {
    const r = await hacBoardApi('/source/sync', 'POST');
    if (r.skipped) message = r.message;
  } catch (err) { message = err.message; }
  await loadHacSource(true); // giữ nội dung đang nhập trên form
  if (message) alert('⛔ ' + message);
  loadHacBoard();
}

function openHacManualAttendanceModal() {
  document.getElementById('hacManualAttendanceForm').reset();
  renderDynamicInputsForModule('HAC_MANUAL_ATTENDANCE', 'dynamicFieldsContainer_HAC_MANUAL_ATTENDANCE');
  document.getElementById('hacManualAttendanceModal').classList.remove('hidden');
}
function closeHacManualAttendanceModal() { document.getElementById('hacManualAttendanceModal').classList.add('hidden'); }

async function submitHacManualAttendance(e) {
  e.preventDefault();
  const employeeCode = document.getElementById('hacManAttEmployeeCode').value.trim();
  const workDate = document.getElementById('hacManAttWorkDate').value;
  if (!employeeCode || !workDate) return alert('⛔ Vui lòng nhập Mã Nhân Viên và Ngày.');
  const recordTypeInput = document.getElementById('hacManAttRecordType').value;
  const checkInRaw = document.getElementById('hacManAttCheckIn').value;
  const checkOutRaw = document.getElementById('hacManAttCheckOut').value;
  const noteInput = document.getElementById('hacManAttNote').value.trim();
  let customData;
  try {
    customData = await collectDynamicFieldsData('HAC_MANUAL_ATTENDANCE');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  try {
    await callCreateAction('attendanceRecords', {
      employeeCode, workDate, recordTypeInput,
      checkInTimeInput: checkInRaw ? new Date(checkInRaw).toISOString() : null,
      checkOutTimeInput: checkOutRaw ? new Date(checkOutRaw).toISOString() : null,
      noteInput, customData
    });
    closeHacManualAttendanceModal();
    await initDatabase(currentUser);
    loadHacBoard();
    alert('✅ Đã bổ sung bản ghi công.');
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

function openHacEditAttendanceModal(id) {
  const r = hacBoardRows.find(x => x.id === Number(id));
  if (!r) return;
  document.getElementById('hacEditAttId').value = r.id;
  document.getElementById('hacEditAttRecordType').value = r.recordType;
  document.getElementById('hacEditAttCheckIn').value = r.inAt;
  document.getElementById('hacEditAttCheckOut').value = r.outAt;
  document.getElementById('hacEditAttNote').value = '';
  document.getElementById('hacEditAttendanceModal').classList.remove('hidden');
}
function closeHacEditAttendanceModal() { document.getElementById('hacEditAttendanceModal').classList.add('hidden'); }

async function submitHacEditAttendance(e) {
  e.preventDefault();
  const id = Number(document.getElementById('hacEditAttId').value);
  const recordType = document.getElementById('hacEditAttRecordType').value;
  const checkInRaw = document.getElementById('hacEditAttCheckIn').value;
  const checkOutRaw = document.getElementById('hacEditAttCheckOut').value;
  const note = document.getElementById('hacEditAttNote').value.trim();
  try {
    await callRecordAction('attendanceRecords', id, 'edit', {
      recordType,
      checkInTime: checkInRaw ? new Date(checkInRaw).toISOString() : null,
      checkOutTime: checkOutRaw ? new Date(checkOutRaw).toISOString() : null,
      note
    });
    closeHacEditAttendanceModal();
    await loadHacBoard();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

async function deleteHacAttendanceRecord() {
  const id = Number(document.getElementById('hacEditAttId').value);
  if (!confirm('Xoá vĩnh viễn bản ghi công này?')) return;
  try {
    await callRecordAction('attendanceRecords', id, 'delete', {});
    closeHacEditAttendanceModal();
    await loadHacBoard();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

function openHacLeaveBalanceModal() {
  document.getElementById('hacLeaveBalanceForm').reset();
  document.getElementById('hacLbYear').value = new Date().getFullYear();
  document.getElementById('hacLeaveBalanceModal').classList.remove('hidden');
}
function closeHacLeaveBalanceModal() { document.getElementById('hacLeaveBalanceModal').classList.add('hidden'); }

async function submitHacLeaveBalance(e) {
  e.preventDefault();
  const employeeCode = document.getElementById('hacLbEmployeeCode').value.trim();
  const year = Number(document.getElementById('hacLbYear').value);
  const totalDays = Number(document.getElementById('hacLbTotalDays').value);
  if (!employeeCode || !year || !Number.isFinite(totalDays)) return alert('⛔ Vui lòng điền đủ thông tin.');
  try {
    await callCreateAction('leaveBalances', { employeeCode, year, totalDays });
    closeHacLeaveBalanceModal();
    loadHacMgrLeave();
    alert('✅ Đã tạo bảng phép năm.');
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

function renderHacHoConfigForm() {
  const cfg = DB.attendanceHoConfig || {};
  document.getElementById('hacCfgExplainDays').value = cfg.explainDays ?? 3;
  document.getElementById('hacCfgExplainRemind').checked = cfg.explainRemind !== false;
  renderHacSaturdayGroups();
}

async function submitHacHoConfig(e) {
  e.preventDefault();
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 11/2026, "Item 7" go-live): trước đây KHÔNG chụp snapshot/rollback
  // khi lưu thất bại (409/mất mạng) — UI vẫn hiện cấu hình MỚI dù chưa hề lưu được, F5 mới lộ ra mất.
  const prevConfig = { ...(DB.attendanceHoConfig || {}) };
  DB.attendanceHoConfig = {
    ...prevConfig, // giữ nhóm làm thứ 7
    standardHoursPerDay: DB.attendanceHoConfig?.standardHoursPerDay || 8, // giờ của các ca sửa ở module-conghop-ca.js
    explainDays: document.getElementById('hacCfgExplainDays').value === '' ? 3 : Number(document.getElementById('hacCfgExplainDays').value),
    explainRemind: document.getElementById('hacCfgExplainRemind').checked
  };
  const ok = await syncStorage('attendanceHoConfig', { baseline: prevConfig });
  if (!ok) { DB.attendanceHoConfig = prevConfig; return; }
  alert('✅ Đã lưu hạn giải trình.');
}

// ===== Nhóm làm thứ 7 của khối HO (v32.95) — attendanceHoConfig.saturdayGroups, máy chủ kiểm ở lib/attendance.js cleanSaturdayGroups() =====
let editingHacSaturdayId = null;
const hacSaturdayGroups = () => DB.attendanceHoConfig?.saturdayGroups || [];
function renderHacSaturdayGroups() {
  const list = [...hacSaturdayGroups()].sort((a, b) => (a.to ? 1 : 0) - (b.to ? 1 : 0) || a.name.localeCompare(b.name, 'vi'));
  document.getElementById('hacSaturdayEmpty').classList.toggle('hidden', list.length > 0);
  document.getElementById('hacSaturdayBody').innerHTML = list.map(g => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-2 font-semibold">${escapeHtml(g.name)}</td>
      <td class="p-2">${g.allDepts ? 'Toàn khối HO <span class="text-gray-500">(trừ phòng ban có nhóm riêng)</span>' : escapeHtml(g.depts.join(', '))}</td>
      <td class="p-2 whitespace-nowrap">${escapeHtml(g.startTime)} – ${escapeHtml(g.endTime)}</td>
      <td class="p-2">${g.credit === 0.5 ? '0,5' : '1'}</td>
      <td class="p-2">${g.cycle === 'ALTERNATE' ? 'Cách tuần' : 'Hằng tuần'}</td>
      <td class="p-2">${formatDateVN(g.from)}${g.to ? ` – ${formatDateVN(g.to)}` : ''}</td>
      <td class="p-2">${g.standardDays ? g.standardDays.toLocaleString('vi-VN') : 'Theo mức chung'}</td>
      <td class="p-2 whitespace-nowrap">
        <button type="button" data-op="openHacSaturdayModal" data-arg0="${g.id}" class="text-indigo-600 hover:text-indigo-800 text-[11px] font-bold mr-2">✏️ Sửa</button>
        <button type="button" data-op="deleteHacSaturdayGroup" data-arg0="${g.id}" class="bg-gray-200 text-gray-700 px-2 py-1 rounded text-[11px] font-bold hover:bg-gray-300">Xoá</button>
      </td>
    </tr>`).join('');
}
function openHacSaturdayModal(id) {
  const g = hacSaturdayGroups().find(x => x.id === Number(id));
  editingHacSaturdayId = g ? g.id : null;
  document.getElementById('hacSaturdayForm').reset();
  document.getElementById('hacSaturdayModalTitle').textContent = g ? '✏️ Sửa Nhóm Làm Thứ 7' : '📅 Thêm Nhóm Làm Thứ 7';
  const v = g || { startTime: '08:00', endTime: '12:00', credit: 0.5, cycle: 'WEEKLY', from: hacLocalDay(new Date()), depts: [] };
  const set = (field, value) => { document.getElementById(`hacSat${field}`).value = value ?? ''; };
  set('Name', v.name); set('StartTime', v.startTime); set('EndTime', v.endTime); set('Credit', v.credit); set('Cycle', v.cycle); set('From', v.from); set('To', v.to); set('StandardDays', v.standardDays);
  document.getElementById('hacSatStandardDays').disabled = !currentUser?.perms?.hrPayrollManage; // mẫu số tính lương, máy chủ cũng chặn
  document.getElementById('hacSatAllDepts').checked = !!v.allDepts;
  // Phòng ban đã chọn mà không còn trong danh mục vẫn hiện để bỏ tick được.
  const depts = [...new Set([...(DB.depts || []), ...(v.depts || [])])];
  document.getElementById('hacSatDepts').innerHTML = depts.map(d => `<label class="flex items-center gap-2 py-0.5"><input type="checkbox" value="${escapeHtml(d)}" ${v.depts?.includes(d) ? 'checked' : ''}><span>${escapeHtml(d)}</span></label>`).join('');
  onHacSatAllDeptsChange();
  document.getElementById('hacSaturdayModal').classList.remove('hidden');
}
function closeHacSaturdayModal() { document.getElementById('hacSaturdayModal').classList.add('hidden'); }
function onHacSatAllDeptsChange() { document.getElementById('hacSatDepts').classList.toggle('hidden', document.getElementById('hacSatAllDepts').checked); }
async function saveHacSaturdayGroups(next) {
  const prev = { ...(DB.attendanceHoConfig || {}) };
  DB.attendanceHoConfig = { ...prev, saturdayGroups: next };
  const ok = await syncStorage('attendanceHoConfig', { baseline: prev });
  if (!ok) DB.attendanceHoConfig = prev;
  renderHacSaturdayGroups();
  return ok;
}
async function submitHacSaturdayGroup(e) {
  e.preventDefault();
  const val = (field) => document.getElementById(`hacSat${field}`).value.trim();
  const allDepts = document.getElementById('hacSatAllDepts').checked;
  const depts = allDepts ? [] : [...document.querySelectorAll('#hacSatDepts input:checked')].map(el => el.value);
  if (!allDepts && !depts.length) return alert('⛔ Vui lòng chọn ít nhất một phòng ban, hoặc tick Toàn khối HO.');
  if (val('EndTime') <= val('StartTime')) return alert('⛔ Giờ ra phải sau giờ vào.');
  const group = {
    id: editingHacSaturdayId || Math.max(Date.now(), ...hacSaturdayGroups().map(g => g.id + 1)), name: val('Name'), allDepts, depts, startTime: val('StartTime'), endTime: val('EndTime'), credit: Number(val('Credit')),
    cycle: val('Cycle'), from: val('From'), to: val('To') || null, standardDays: val('StandardDays') ? Number(val('StandardDays')) : null
  };
  const list = hacSaturdayGroups();
  if (await saveHacSaturdayGroups(editingHacSaturdayId ? list.map(g => (g.id === editingHacSaturdayId ? group : g)) : [...list, group])) closeHacSaturdayModal();
}
async function deleteHacSaturdayGroup(id) {
  const g = hacSaturdayGroups().find(x => x.id === Number(id));
  if (!g || !confirm(`Xoá nhóm "${g.name}"? Các thứ 7 trước đây của nhóm này cũng không còn được tính là ngày làm. Nếu chỉ muốn dừng từ nay, hãy bấm Sửa và nhập "Đến ngày".`)) return;
  await saveHacSaturdayGroups(hacSaturdayGroups().filter(x => x.id !== g.id));
}

// Ngày lễ hằng năm (yearly): năm ở date là năm bắt đầu áp dụng, các năm trước giữ như cũ. date là khoá duy nhất của từng dòng.
const HAC_HOLIDAY_DOW = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const hacHolidayDow = (day) => HAC_HOLIDAY_DOW[new Date(`${day}T00:00:00`).getDay()];
const hacHolidayIn = (h, year) => (h.yearly ? Number(h.date.slice(0, 4)) <= year && (!h.date.endsWith('-02-29') || new Date(year, 1, 29).getMonth() === 1) : h.date.startsWith(`${year}-`));
function renderHacHolidayTable(year) {
  const all = (DB.publicHolidays || []).filter(h => h.date), sel = document.getElementById('hacHolidayYear'), now = new Date().getFullYear(), shown = Number(typeof year === 'number' ? year : sel.value) || now;
  sel.innerHTML = [...new Set([...all.map(h => Number(h.date.slice(0, 4))), now, now + 1, shown])].sort((a, b) => b - a).map(y => `<option value="${y}">${y}</option>`).join(''); sel.value = String(shown);
  const list = all.filter(h => hacHolidayIn(h, shown)).map(h => ({ ...h, day: `${shown}${h.date.slice(4)}` })).sort((a, b) => a.day.localeCompare(b.day));
  document.getElementById('hacHolidayCount').textContent = `${new Set(list.map(h => h.day)).size} ngày nghỉ lễ trong năm`;
  document.getElementById('hacHolidayEmpty').classList.toggle('hidden', list.length > 0);
  // Sửa, Xoá định danh theo h.date, không dùng vị trí trong danh sách đã lọc và xếp lại.
  document.getElementById('hacHolidayBody').innerHTML = list.map(h => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-2 font-bold whitespace-nowrap">${escapeHtml(h.yearly ? formatDateVN(h.date).slice(0, 5) : formatDateVN(h.date))}</td>
      <td class="p-2 whitespace-nowrap">${hacHolidayDow(h.day)}</td>
      <td class="p-2">${escapeHtml(h.name)}</td>
      <td class="p-2 whitespace-nowrap">${h.yearly ? `<span class="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-[11px] font-bold">🔁 Hằng năm</span> <span class="text-gray-600">từ ${escapeHtml(h.date.slice(0, 4))}</span>` : `<span class="bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full text-[11px] font-bold">Chỉ năm ${escapeHtml(h.date.slice(0, 4))}</span>`}</td>
      <td class="p-2 whitespace-nowrap">
        <button type="button" data-op="editHacHoliday" data-arg0="${escapeHtml(h.date)}" class="bg-white border px-2 py-1 rounded text-[11px] font-bold hover:bg-gray-50">✏️ Sửa</button>
        <button type="button" data-op="deleteHacHoliday" data-arg0="${escapeHtml(h.date)}" class="bg-gray-200 text-gray-700 px-2 py-1 rounded text-[11px] font-bold hover:bg-gray-300">🗑️ Xoá</button>
      </td>
    </tr>`).join('');
}

// Ngày (khoá duy nhất) của ngày lễ đang sửa; null: đang thêm mới.
let editingHacHolidayDate = null;
function openHacHolidayModal() {
  editingHacHolidayDate = null;
  document.getElementById('hacHolidayForm').reset();
  document.getElementById('hacHolidayModalTitle').textContent = '📅 Thêm Ngày Lễ'; syncHacHolidayForm();
  document.getElementById('hacHolidayModal').classList.remove('hidden');
}

function editHacHoliday(date) {
  const h = (DB.publicHolidays || []).find(x => x.date === date);
  if (!h) return;
  editingHacHolidayDate = date;
  document.getElementById('hacHolidayForm').reset(); document.getElementById('hacHolidayYearly').checked = !!h.yearly; setHacHolidayDay(h.date);
  document.getElementById('hacHolidayDate').value = h.date;
  document.getElementById('hacHolidayName').value = h.name;
  document.getElementById('hacHolidayModalTitle').textContent = '✏️ Sửa Ngày Lễ'; syncHacHolidayForm();
  document.getElementById('hacHolidayModal').classList.remove('hidden');
}

function closeHacHolidayModal() {
  editingHacHolidayDate = null;
  document.getElementById('hacHolidayModal').classList.add('hidden');
}

// Ngày đang chọn trên form. Hằng năm: năm bắt đầu là năm nay, đang sửa thì giữ năm cũ.
function hacHolidayPicked() {
  const val = (id) => document.getElementById(id).value, yearly = document.getElementById('hacHolidayYearly').checked;
  return { yearly, date: yearly ? `${(editingHacHolidayDate || String(new Date().getFullYear())).slice(0, 4)}-${val('hacHolidayMonth')}-${val('hacHolidayDay')}` : val('hacHolidayDate') };
}
// Bật, tắt "hằng năm": mang ngày đang chọn sang ô bên kia. Tắt thì giữ năm của ngày đang sửa, thêm mới thì năm nay.
function toggleHacHolidayYearly() {
  const el = (id) => document.getElementById(id);
  if (el('hacHolidayYearly').checked) setHacHolidayDay(el('hacHolidayDate').value); else el('hacHolidayDate').value = `${(el('hacHolidayDate').value || editingHacHolidayDate || String(new Date().getFullYear())).slice(0, 4)}-${el('hacHolidayMonth').value}-${el('hacHolidayDay').value}`;
  syncHacHolidayForm();
}
// Đặt hai ô Ngày, Tháng. 29/02 không khai hằng năm được: chọn sẵn 28.
function setHacHolidayDay(date) {
  if (!date) return; const el = (id) => document.getElementById(id);
  syncHacHolidayForm(); el('hacHolidayMonth').value = date.slice(5, 7); syncHacHolidayForm(); el('hacHolidayDay').value = date.slice(5) === '02-29' ? '28' : date.slice(8);
}
function syncHacHolidayForm() {
  const el = (id) => document.getElementById(id), two = (n) => String(n).padStart(2, '0'), options = (n) => Array.from({ length: n }, (_, i) => `<option value="${two(i + 1)}">${two(i + 1)}</option>`).join('');
  if (!el('hacHolidayMonth').options.length) el('hacHolidayMonth').innerHTML = options(12);
  // Tháng 2 chỉ tới 28: ngày 29/02 không phải năm nào cũng có.
  const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(el('hacHolidayMonth').value || 1) - 1], day = el('hacHolidayDay').value || '01';
  if (el('hacHolidayDay').options.length !== days) { el('hacHolidayDay').innerHTML = options(days); el('hacHolidayDay').value = Number(day) > days ? two(days) : day; }
  const { yearly, date } = hacHolidayPicked(), now = new Date().getFullYear();
  el('hacHolidayDate').required = !yearly; // ô ẩn mà bắt buộc thì trình duyệt chặn nút Lưu
  el('hacHolidayOnce').classList.toggle('hidden', yearly); el('hacHolidayEvery').classList.toggle('hidden', !yearly);
  el('hacHolidayHint').textContent = !date ? '' : yearly ? `Nghỉ ngày ${formatDateVN(date).slice(0, 5)} mọi năm, tính từ năm ${date.slice(0, 4)}. Năm ${now + 1} là ${hacHolidayDow(`${now + 1}${date.slice(4)}`)}.` : `Chỉ nghỉ ngày ${formatDateVN(date)} (${hacHolidayDow(date)}), các năm khác không áp dụng.`;
}
async function submitHacHoliday(e) {
  e.preventDefault();
  const name = document.getElementById('hacHolidayName').value.trim(), { date, yearly } = hacHolidayPicked(), editing = editingHacHolidayDate, old = (DB.publicHolidays || []).map(h => ({ ...h }));
  if (!date || !name) return alert('⛔ Vui lòng nhập đủ Ngày và Tên ngày lễ.');
  if (editing != null && !old.some(h => h.date === editing)) {
    alert('⚠️ Ngày lễ đang sửa không còn tồn tại (có thể vừa bị xoá) — huỷ sửa, vui lòng thêm lại nếu cần.');
    closeHacHolidayModal(); renderHacHolidayTable();
    return;
  }
  const others = old.filter(h => h.date !== editing), sameDay = others.filter(h => h.date.slice(4) === date.slice(4));
  const clash = sameDay.find(h => h.yearly && (yearly || h.date <= date)) || (!yearly && sameDay.find(h => h.date === date));
  if (clash) return alert(`⛔ Ngày này đã có trong danh mục: ${clash.name}${clash.yearly ? ' (hằng năm)' : ''}.`);
  // Chuyển sang hằng năm: các dòng khai lẻ cùng ngày từ năm bắt đầu trở đi không còn cần.
  const extra = yearly ? sameDay.filter(h => h.date >= date) : [];
  if (extra.length && !confirm(`Đã khai riêng ${extra.map(h => formatDateVN(h.date)).join(', ')}. Gộp vào ngày hằng năm này?`)) return;
  DB.publicHolidays = [...others.filter(h => !extra.includes(h)), { date, name, ...(yearly ? { yearly: true } : {}) }];
  // Danh mục khoá theo ngày, không có id: phải truyền arrayKeyFn, nếu không thì gộp sai khi có người khác vừa lưu.
  if (!await syncStorage('publicHolidays', { baseline: old, arrayKeyFn: (h) => h.date, extraConflictCheck: (fresh, added) => added.some(x => fresh.some(h => h.date === x.date)) })) { DB.publicHolidays = old; return; }
  closeHacHolidayModal(); renderHacHolidayTable(yearly ? undefined : Number(date.slice(0, 4)));
}

async function deleteHacHoliday(date) {
  const h = (DB.publicHolidays || []).find(x => x.date === date); if (!h) return renderHacHolidayTable();
  if (!confirm(h.yearly ? `Xoá "${h.name}"? Đây là ngày lễ hằng năm: mọi năm từ ${date.slice(0, 4)}, kể cả các ngày đã qua, sẽ không còn là ngày lễ.` : 'Xoá ngày lễ này?')) return;
  const prevHolidays = (DB.publicHolidays || []).map(x => ({ ...x }));
  DB.publicHolidays = prevHolidays.filter(x => x.date !== date);
  const ok = await syncStorage('publicHolidays', { baseline: prevHolidays, arrayKeyFn: (x) => x.date });
  if (!ok) { DB.publicHolidays = prevHolidays; return; }
  renderHacHolidayTable();
}

function renderHacShiftTemplateTable() {
  const list = [...(DB.shiftTemplates || [])].sort((a, b) => (a.shiftCode || '').localeCompare(b.shiftCode || ''));
  const body = document.getElementById('hacShiftTemplateBody');
  document.getElementById('hacShiftTemplateEmpty').classList.toggle('hidden', list.length > 0);
  body.innerHTML = list.map(t => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-2 font-mono">${escapeHtml(t.shiftCode)}</td>
      <td class="p-2">${escapeHtml(t.shiftName)}${t.isNightShift ? ' 🌙' : ''}</td>
      <td class="p-2">${escapeHtml(hacShiftTimes(t))}${t.startTime2 ? `<br><span class="text-gray-500">Ca gãy, chấm ${Number(t.punches) === 2 ? 2 : 4} lần</span>` : ''}</td>
      <td class="p-2">${t.standardHours}</td>
      <td class="p-2">${hacStScopeCell(t)}</td>
      <td class="p-2">${t.isActive === false ? '<span class="text-gray-400 font-bold">Ngừng dùng</span>' : '<span class="text-green-700 font-bold">Đang dùng</span>'}</td>
      <td class="p-2 whitespace-nowrap">
        <button type="button" data-op="editHacShiftTemplate" data-arg0="${t.id}" class="text-indigo-600 hover:text-indigo-800 text-[11px] font-bold mr-2">✏️ Sửa</button>
        <button type="button" data-op="toggleHacShiftTemplateActive" data-arg0="${t.id}" class="bg-gray-200 text-gray-700 px-2 py-1 rounded text-[11px] font-bold hover:bg-gray-300">${t.isActive === false ? 'Bật lại' : 'Ngừng dùng'}</button>
      </td>
    </tr>
  `).join('');
}

// editingHacShiftTemplateId — id mẫu ca đang SỬA qua modal dùng chung với "Thêm" (10/2026, thêm nút
// "✏️ Sửa" — trước đây chỉ Thêm/Ngừng dùng, gõ sai giờ/tên/số giờ chuẩn không sửa tại chỗ được; cùng
// khuôn editHacHoliday() ngay trên). null = đang ở chế độ THÊM MỚI. Sửa AN TOÀN kể cả đổi Mã Ca: lịch
// phân ca (shiftRosters) tham chiếu mẫu ca theo shiftTemplateId (xem lib/attendance.js), không theo mã.
let editingHacShiftTemplateId = null;

function setHacShiftTemplateModalTitle(isEdit) {
  const title = document.getElementById('hacShiftTemplateModalTitle');
  if (title) title.textContent = isEdit ? '✏️ Sửa Mẫu Ca Làm Việc' : '🕒 Thêm Mẫu Ca Làm Việc';
}

function openHacShiftTemplateModal() {
  editingHacShiftTemplateId = null;
  document.getElementById('hacShiftTemplateForm').reset();
  renderHacStScope([]);
  setHacShiftTemplateModalTitle(false);
  onHacStSplitChange();
  document.getElementById('hacShiftTemplateModal').classList.remove('hidden');
}

function editHacShiftTemplate(id) {
  const t = (DB.shiftTemplates || []).find(x => x.id === Number(id));
  if (!t) return;
  editingHacShiftTemplateId = t.id;
  document.getElementById('hacShiftTemplateForm').reset();
  document.getElementById('hacStShiftCode').value = t.shiftCode || '';
  renderHacStScope(t.stores);
  document.getElementById('hacStShiftName').value = t.shiftName || '';
  document.getElementById('hacStStartTime').value = t.startTime || '';
  document.getElementById('hacStEndTime').value = t.endTime || '';
  document.getElementById('hacStBreakMinutes').value = t.breakMinutes ?? 0;
  document.getElementById('hacStStandardHours').value = t.standardHours ?? '';
  document.getElementById('hacStIsNightShift').checked = !!t.isNightShift;
  document.getElementById('hacStIsSplit').checked = !!t.startTime2;
  document.getElementById('hacStStartTime2').value = t.startTime2 || '';
  document.getElementById('hacStEndTime2').value = t.endTime2 || '';
  document.getElementById('hacStPunches').value = Number(t.punches) === 2 ? '2' : '4';
  onHacStSplitChange();
  setHacShiftTemplateModalTitle(true);
  document.getElementById('hacShiftTemplateModal').classList.remove('hidden');
}

function onHacStSplitChange() {
  const on = document.getElementById('hacStIsSplit').checked;
  document.getElementById('hacStSplitBox').classList.toggle('hidden', !on);
  ['hacStStartTime2', 'hacStEndTime2'].forEach(id => { document.getElementById(id).required = on; });
}
function closeHacShiftTemplateModal() {
  editingHacShiftTemplateId = null;
  document.getElementById('hacShiftTemplateModal').classList.add('hidden');
}

async function submitHacShiftTemplate(e) {
  e.preventDefault();
  const shiftCode = document.getElementById('hacStShiftCode').value.trim().toUpperCase();
  const shiftName = document.getElementById('hacStShiftName').value.trim();
  const startTime = document.getElementById('hacStStartTime').value;
  const endTime = document.getElementById('hacStEndTime').value;
  const standardHours = Number(document.getElementById('hacStStandardHours').value);
  if (!shiftCode || !shiftName || !startTime || !endTime || !Number.isFinite(standardHours)) return alert('⛔ Vui lòng điền đủ thông tin.');
  const isEdit = editingHacShiftTemplateId != null, stores = readHacStScope();
  if (stores && !stores.length) return alert('⛔ Vui lòng chọn ít nhất một siêu thị, hoặc chọn Toàn bộ siêu thị.');
  // Trùng Mã Ca: chặn khi trùng với mẫu ca KHÁC — riêng đang sửa thì mã GIỮ NGUYÊN của chính nó không
  // tính là trùng (cho phép chỉ sửa giờ/tên mà không phải đổi mã).
  if ((DB.shiftTemplates || []).some(t => t.shiftCode === shiftCode && t.id !== editingHacShiftTemplateId)) return alert('⛔ Mã Ca này đã tồn tại.');
  const breakMinutes = Number(document.getElementById('hacStBreakMinutes').value) || 0;
  const isNightShift = document.getElementById('hacStIsNightShift').checked;
  // Ca gãy: buổi 2 và số lần phải chấm trong ngày.
  const isSplit = document.getElementById('hacStIsSplit').checked;
  const split = { startTime2: isSplit ? document.getElementById('hacStStartTime2').value : null, endTime2: isSplit ? document.getElementById('hacStEndTime2').value : null, punches: isSplit ? Number(document.getElementById('hacStPunches').value) : null };
  if (isSplit && (!split.startTime2 || !split.endTime2)) return alert('⛔ Ca gãy phải nhập đủ giờ của buổi 2.');
  const prevList = DB.shiftTemplates || [];
  if (isEdit) {
    const idx = prevList.findIndex(t => t.id === editingHacShiftTemplateId);
    if (idx === -1) {
      alert('⚠️ Mẫu ca đang sửa không còn tồn tại (có thể vừa bị xoá) — huỷ sửa, vui lòng thêm lại nếu cần.');
      closeHacShiftTemplateModal();
      renderHacShiftTemplateTable();
      return;
    }
    const next = [...prevList];
    // Giữ nguyên id + isActive (bật/tắt qua nút "Ngừng dùng"/"Bật lại" riêng, form không có ô này).
    next[idx] = { ...prevList[idx], shiftCode, shiftName, startTime, endTime, ...split, breakMinutes, isNightShift, standardHours, stores };
    DB.shiftTemplates = next;
  } else {
    const nextId = (prevList.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0)) + 1;
    DB.shiftTemplates = [...prevList, { id: nextId, shiftCode, shiftName, startTime, endTime, ...split, breakMinutes, isNightShift, standardHours, isActive: true, stores }];
  }
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const ok = await syncStorage('shiftTemplates', { baseline: prevList });
  if (!ok) { DB.shiftTemplates = prevList; return; }
  closeHacShiftTemplateModal();
  renderHacShiftTemplateTable();
}

async function toggleHacShiftTemplateActive(id) {
  const prevList = DB.shiftTemplates || [];
  DB.shiftTemplates = prevList.map(t => t.id === Number(id) ? { ...t, isActive: t.isActive === false } : t);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const ok = await syncStorage('shiftTemplates', { baseline: prevList });
  if (!ok) { DB.shiftTemplates = prevList; return; }
  renderHacShiftTemplateTable();
}

// ---------- API Key Máy Chấm Công (routes/attendanceClockAdmin.js) — mirror ĐÚNG khuôn API Xác Thực
// Ngoài (module-hethong-tabs.js), tách riêng endpoint/collection theo lib/attendance.js đầu file. ----------
function renderAttendanceClockApiKeysTable() {
  const tbody = document.getElementById('hacClockKeyBody');
  if (!tbody) return;
  const list = [...(DB.attendanceClockApiKeys || [])].sort((a, b) => (b.id || 0) - (a.id || 0));
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-3 text-center text-gray-400 italic">Chưa có API key nào</td></tr>`;
    return;
  }
  tbody.innerHTML = list.map(k => `
    <tr class="border-b hover:bg-gray-50">
      <td class="py-1.5 px-2 font-semibold">${escapeHtml(k.name)}</td>
      <td class="py-1.5 px-2 font-mono text-gray-500">${escapeHtml(k.keyPrefix)}…</td>
      <td class="py-1.5 px-2">${Array.isArray(k.allowedIps) && k.allowedIps.length ? `<span class="font-mono">${k.allowedIps.map(escapeHtml).join(', ')}</span>` : `<span class="text-gray-400 italic">Mọi IP</span>`}</td>
      <td class="py-1.5 px-2">${k.active === false ? `<span class="text-red-600 font-bold">Đã thu hồi</span>` : `<span class="text-green-700 font-bold">Đang hoạt động</span>`}</td>
      <td class="py-1.5 px-2">${k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '<span class="text-gray-400 italic">Chưa dùng</span>'}</td>
      <td class="py-1.5 px-2">${k.active === false ? '' : `<button type="button" data-op="revokeAttendanceClockApiKeyAction" data-arg0="${k.id}" class="bg-red-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-red-700">Thu hồi</button>`}</td>
    </tr>
  `).join('');
}

async function createAttendanceClockApiKeyAction(e) {
  e.preventDefault();
  const nameInput = document.getElementById('hacClockKeyName');
  const name = nameInput.value.trim();
  if (!name) return;
  const allowedIps = document.getElementById('hacClockKeyAllowedIps').value;
  try {
    const res = await fetch('/api/admin/attendance-clock-api-keys', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, allowedIps })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    const { apiKey, ...record } = body;
    DB.attendanceClockApiKeys = [...(DB.attendanceClockApiKeys || []), record];
    nameInput.value = '';
    document.getElementById('hacClockKeyAllowedIps').value = '';
    renderAttendanceClockApiKeysTable();
    document.getElementById('hacClockKeyRevealValue').textContent = apiKey;
    document.getElementById('hacClockKeyRevealBox').classList.remove('hidden');
  } catch (err) {
    alert(`⛔ Lỗi tạo API key: ${err.message}`);
  }
}

function closeHacClockKeyRevealBox() { document.getElementById('hacClockKeyRevealBox').classList.add('hidden'); }

async function copyAttendanceClockApiKeyReveal() {
  const value = document.getElementById('hacClockKeyRevealValue').textContent;
  try {
    await navigator.clipboard.writeText(value);
    alert('✅ Đã sao chép API key vào bộ nhớ tạm.');
  } catch (err) {
    alert('⛔ Không tự sao chép được — vui lòng bôi đen và sao chép thủ công.');
  }
}

async function revokeAttendanceClockApiKeyAction(id) {
  const target = (DB.attendanceClockApiKeys || []).find(k => k.id === id);
  const name = target ? target.name : '';
  if (!confirm(`Thu hồi API key "${name}"? Máy chấm công đang dùng key này sẽ KHÔNG thể gửi dữ liệu được nữa (không thể hoàn tác).`)) return;
  try {
    const res = await fetch(`/api/admin/attendance-clock-api-keys/${id}/revoke`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    DB.attendanceClockApiKeys = (DB.attendanceClockApiKeys || []).map(k => k.id === id ? { ...k, active: false } : k);
    renderAttendanceClockApiKeysTable();
  } catch (err) {
    alert(`⛔ Lỗi thu hồi API key: ${err.message}`);
  }
}

// ===================== Làm Thêm (v32.99) — dữ liệu từ /api/overtime =====================
let hacOtSelf = null, hacOtSettleRows = [], hacOtSettleCan = false, hacOtSeq = 0, hacOtConfig = null, hacOtManualId = null;
const hacNum = (n) => Number(n || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const hacCompText = (d) => `${hacNum(d.balance?.left)} giờ (${hacNum((d.balance?.left || 0) / (d.hoursPerDay || 8))} ngày)`;
async function hacOtApi(path, method = 'GET', body) {
  const res = await fetch(`/api/overtime${path}`, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Không kết nối được máy chủ');
  return json;
}
const HAC_OT_CATEGORY = { NORMAL: 'Làm thêm thường', STOCKTAKE: 'Làm thêm kiểm kê' }, hacOtCategory = (r) => HAC_OT_CATEGORY[r.category] || HAC_OT_CATEGORY.NORMAL;
const hacOtExpiryText = (day) => (day ? `, dùng đến hết ${formatDateVN(day)}` : '');
const HAC_OT_DAY_TYPES = { HOLIDAY_SHIFT: 'ca ngày lễ', HOLIDAY: 'ngày lễ', SATURDAY: 'thứ 7', REST: 'ngày nghỉ', WORKDAY: 'ngày thường' };
const hacOtRange = (r) => `${r.startTime} – ${r.endTime}${r.endTime <= r.startTime ? ' (hôm sau)' : ''}`;
const hacOtRates = (bands) => (bands || []).map(b => `× ${hacNum(b.rate)} <span class="text-gray-600">${HAC_OT_DAY_TYPES[b.dayType] || ''}${bands.length > 1 ? `, ${hacNum(b.minutes / 60)} giờ` : ''}</span>`).join('<br>') || '—';
function hacOtStatusChip(r) {
  return { PENDING: hacChip('a', `⏳ Chờ ${escapeHtml(r.managerName || 'quản lý duyệt')}`), APPROVED: hacChip('b', '⏳ Chờ Nhân Sự chốt'), SETTLED: hacChip('g', '✅ Đã chốt'), REJECTED: hacChip('r', r.rejectedBy === 'HR' ? '⛔ Nhân Sự từ chối' : '⛔ Quản lý từ chối'), CANCELLED: hacChip('x', '🚫 Đã huỷ') }[r.status] || '';
}
function hacOtResultText(r) {
  if (r.status === 'REJECTED') return r.rejectReason || '';
  if (r.status !== 'SETTLED') return '';
  if (r.settlement === 'LEAVE') return `🏖️ Cộng ${hacNum(r.leaveDays)} ngày phép năm ${r.leaveYear}`;
  if (r.settlement === 'SPLIT') return `💰 Tính lương tháng ${r.payMonth.split('-').reverse().join('/')}: ${hacNum(r.payHours)} giờ. 🌴 Cộng ${hacNum(r.compHours)} giờ nghỉ bù${hacOtExpiryText(r.compExpiresOn)}`;
  return r.settlement === 'PAY' ? `💰 Tính lương tháng ${r.payMonth.split('-').reverse().join('/')}` : `🌴 Cộng ${hacNum(r.compHours)} giờ nghỉ bù${r.compExpiresOn ? `, hạn ${formatDateVN(r.compExpiresOn)}` : ''}`;
}
const hacOtBtn = (op, args, cls, label, title = '') => `<button type="button" data-op="${op}" ${args.map((a, i) => `data-arg${i}="${escapeHtml(String(a))}"`).join(' ')} ${title ? `title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}"` : ''} class="${cls} px-2 py-1 rounded text-[11px] font-bold whitespace-nowrap">${label}</button>`;
const hacIsHolidayShift = (r) => r.kind === 'HOLIDAY_SHIFT', HAC_OT_ACTIONS = { SPLIT: 'Lương + Nghỉ bù', PAY: 'Chỉ tính lương', COMP: 'Chỉ nghỉ bù', LEAVE: 'Cộng phép' };
const hacOtPrintBtn = (r) => hacOtBtn('viewHacOvertimeSlip', [r.id], 'bg-white border hover:bg-gray-50', '🖨️ In Phiếu');

// ----- Của Tôi -----
async function loadHacOtSelf() {
  const empty = document.getElementById('hacOtSelfEmpty');
  try { hacOtSelf = await hacOtApi('/mine'); } catch (err) { hacOtSelf = null; document.getElementById('hacOtSelfBody').innerHTML = ''; empty.textContent = `⛔ ${err.message}`; document.getElementById('hacSelfCompBalance').textContent = '—'; return; }
  const d = hacOtSelf, rows = d.requests;
  document.getElementById('hacSelfCompBalance').textContent = hacCompText(d);
  document.getElementById('hacOtSelfStats').innerHTML = hacStat('bg-green-50', 'Làm thêm tháng này', `${hacNum(d.monthHours)} giờ`) + hacStat('bg-blue-50', 'Quỹ nghỉ bù còn lại', hacCompText(d)) + hacStat('bg-amber-50', 'Nghỉ bù hết hạn gần nhất', d.balance?.nextExpiry ? formatDateVN(d.balance.nextExpiry) : '—');
  empty.textContent = rows.length ? '' : 'Chưa có đơn làm thêm nào.';
  document.getElementById('hacOtSelfBody').innerHTML = rows.map(r => {
    const x = r.result || r.planned, live = ['PENDING', 'APPROVED'].includes(r.status);
    return `<tr class="border-b hover:bg-gray-50"><td class="p-2 whitespace-nowrap">${hacDayLabel(r.workDate)}</td><td class="p-2 whitespace-nowrap">${hacOtRange(r)}</td><td class="p-2">${escapeHtml(r.content)}${r.category === 'STOCKTAKE' ? `<br>${hacChip('b', '📦 Kiểm kê')}` : ''}</td>
      <td class="p-2">${x ? `${hacNum(x.hours)} giờ${r.result ? '' : ' <span class="text-gray-600">dự kiến</span>'}` : ''}</td><td class="p-2">${x ? hacOtRates(x.bands) : ''}</td><td class="p-2">${x ? `${hacNum(x.weighted)} giờ` : ''}</td>
      <td class="p-2">${hacOtStatusChip(r)}${hacInfoBlock(r)}</td><td class="p-2">${escapeHtml(hacOtResultText(r))}</td>
      <td class="p-2 space-x-1">${hacAnswerBtn('OT', r)} ${hacOtPrintBtn(r)} ${live ? hacOtBtn('cancelHacOvertime', [r.id], 'bg-gray-200 text-gray-800 hover:bg-gray-300', 'Huỷ Đơn') : ''}</td></tr>`;
  }).join('');
}
const readHacOtForm = () => Object.fromEntries([['workDate', 'hacOtDate'], ['startTime', 'hacOtFrom'], ['endTime', 'hacOtTo'], ['breakMinutes', 'hacOtBreak'], ['category', 'hacOtCategory'], ['content', 'hacOtContent']].map(([k, id]) => [k, k === 'breakMinutes' ? Number(document.getElementById(id).value || 0) : document.getElementById(id).value.trim()]));
let hacOtPreviewSeq = 0;
// Kết quả dự kiến theo cách chốt mặc định; Nhân Sự vẫn đổi được cho từng đơn.
function hacOtPlanText(d) {
  const p = d.planned, a = hacOtAmounts(p, d.settleDefault, { payRate: null, compBy: d.compBy, hoursPerDay: d.hoursPerDay }), comp = `Cộng nghỉ bù: <b>${hacNum(a.comp)} giờ</b> (${hacNum(a.comp / d.hoursPerDay)} ngày)${hacOtExpiryText(p.compExpiresOn)}.`;
  return d.settleDefault === 'LEAVE' ? `Cộng phép: <b>${hacNum(a.leave)} ngày</b>.` : [a.pay ? `Tính lương: <b>${hacNum(a.pay)} giờ</b>.` : '', a.comp ? comp : ''].filter(Boolean).join(' ');
}
// Số vào lương, nghỉ bù, phép theo từng cách chốt; cùng công thức với máy chủ (routes/overtime.js).
function hacOtAmounts(x, action, s) {
  const earned = s.compBy === 'ACTUAL' ? x.hours : x.weighted, rest = x.split ? x.split.comp : (x.bands || []).reduce((t, b) => t + b.minutes * Math.max(0, b.rate - s.payRate), 0) / 60;
  return { pay: action === 'PAY' ? x.weighted : action === 'SPLIT' ? x.weighted - rest : 0, comp: action === 'COMP' ? earned : action === 'SPLIT' ? rest : 0, leave: action === 'LEAVE' ? earned / s.hoursPerDay : 0 };
}
async function previewHacOvertime() {
  const f = readHacOtForm(), el = document.getElementById('hacOtPreview'), seq = ++hacOtPreviewSeq;
  if (!f.workDate || !f.startTime || !f.endTime) return;
  let html;
  try {
    const d = await hacOtApi('/preview', 'POST', f), p = d.planned, l = d.limit;
    html = `Dự kiến <b>${hacNum(p.hours)} giờ</b> (${p.bands.map(b => `${hacNum(b.minutes / 60)} giờ × ${hacNum(b.rate)} ${HAC_OT_DAY_TYPES[b.dayType]}`).join(', ')}) = <b>${hacNum(p.weighted)} giờ quy đổi</b>. Người duyệt: <b>${escapeHtml(d.managerName || 'Nhân Sự')}</b>.<br>${hacOtPlanText(d)}<br>Số chính thức tính theo giờ máy chấm công khi Nhân Sự chốt.`
      + (l.overMonth ? ` <span class="text-red-700 font-bold">⚠️ Sẽ vượt ${hacNum(l.maxMonth)} giờ trong tháng.</span>` : '') + (l.overYear ? ` <span class="text-red-700 font-bold">⚠️ Sẽ vượt ${hacNum(l.maxYear)} giờ trong năm.</span>` : '');
  } catch (err) { html = `<span class="text-red-700 font-bold">⛔ ${escapeHtml(err.message)}</span>`; }
  if (seq === hacOtPreviewSeq) el.innerHTML = html;
}
async function submitHacOvertime(e) {
  e.preventDefault();
  const btn = document.querySelector('#hacOtForm button[type=submit]');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const { item } = await hacOtApi('', 'POST', readHacOtForm());
    hacOtPreviewSeq++;
    document.getElementById('hacOtForm').reset();
    document.getElementById('hacOtPreview').textContent = `✅ Đã gửi đơn. Người duyệt: ${item.managerName || 'Nhân Sự'}.`;
    await loadHacOtSelf();
  } catch (err) { alert('⛔ ' + err.message); }
  btn.disabled = false;
}
async function cancelHacOvertime(id) {
  if (!confirm('Huỷ đơn làm thêm này?')) return;
  try { await hacOtApi(`/${id}/cancel`, 'POST', {}); } catch (err) { alert('⛔ ' + err.message); }
  loadHacOtSelf();
}

// ----- Quản lý trực tiếp duyệt -----
async function loadHacOtPending() {
  const body = document.getElementById('hacOtPendingBody'), empty = document.getElementById('hacOtPendingEmpty');
  try { hacOtPending = (await hacOtApi('/pending')).rows; } catch (err) { hacOtPending = []; listFindHide('hacOt'); body.innerHTML = ''; empty.textContent = `⛔ ${err.message}`; return; }
  renderHacOtPending();
}
function renderHacOtPending() {
  const body = document.getElementById('hacOtPendingBody'), empty = document.getElementById('hacOtPendingEmpty'), turn = (hacOtPending || []).filter(hacIsMyTurn);
  const rows = listFindFilter('hacOt', turn, { ...HAC_FIND, draw: renderHacOtPending }); listFindSync('hacOt');
  empty.textContent = rows.length ? '' : turn.length ? HAC_NO_MATCH : 'Không có đơn làm thêm nào đang chờ bạn duyệt.';
  body.innerHTML = rows.map(r => `<tr class="border-b hover:bg-gray-50">${hacPickCell('OT', r)}<td class="p-2"><b class="font-mono">${escapeHtml(r.employeeCode)}</b> ${escapeHtml(r.name)}<br><span class="text-gray-600">${escapeHtml(r.dept)}</span></td>
      <td class="p-2 whitespace-nowrap">${hacDayLabel(r.workDate)}</td><td class="p-2">${hacOtRange(r)}<br>${hacNum(r.planned.hours)} giờ, ${hacOtRates(r.planned.bands)}</td><td class="p-2">${escapeHtml(r.content)}${r.category === 'STOCKTAKE' ? `<br>${hacChip('b', '📦 Kiểm kê')}` : ''}${hacInfoBlock(r)}</td>
      <td class="p-2">${hacNum(r.limit.month)} / ${hacNum(r.limit.maxMonth)} giờ ${r.limit.overMonth ? hacChip('r', `⚠️ Sẽ vượt ${hacNum(r.limit.maxMonth)} giờ`) : ''} ${r.limit.overYear ? hacChip('r', `⚠️ Sẽ vượt ${hacNum(r.limit.maxYear)} giờ/năm`) : ''}</td>
      <td class="p-2 space-x-1">${hacOtBtn('decideHacOvertime', [r.id, 'yes'], 'bg-teal-600 text-white hover:bg-teal-700', hacApproveLabel(r))} ${hacInfoBtn('OT', r.id, r)} ${hacOtBtn('decideHacOvertime', [r.id, 'no'], 'bg-red-600 text-white hover:bg-red-700', '⛔ Từ Chối')} ${hacOtPrintBtn(r)}</td></tr>`).join('');
  drawHacPickAll('OT'); if (activeHrAttendanceView === 'APPROVE') renderPaneBar('hrApprove');
}
async function decideHacOvertime(id, yes) {
  const r = (hacOtPending || []).find(x => x.id === Number(id)), approve = yes === 'yes';
  if (!r) return;
  let reason = '';
  if (approve) { if (!confirm(`${r.myAction === 'SUBSTITUTE' ? `Đơn này đang chờ ${r.managerName}. Duyệt thay` : 'Duyệt'} đơn làm thêm của ${r.name}, ngày ${formatDateVN(r.workDate)}, ${hacOtRange(r)}?`)) return; } else {
    reason = (prompt('Lý do từ chối:') || '').trim();
    if (!reason) return;
  }
  if (approve && !(await approvalAuthReady())) return;
  try { await hacOtApi(`/${r.id}/decide`, 'POST', { approve, reason }); showApprovalToast(approve ? '✅ Đã duyệt đơn làm thêm.' : '⛔ Đã từ chối đơn làm thêm.'); } catch (err) { alert('⛔ ' + err.message); }
  loadHacOtPending();
}

// ----- Nhân Sự chốt -----
function initHacOtSettleFilters() {
  const from = document.getElementById('hacOtsFrom'), to = document.getElementById('hacOtsTo');
  if (!from.value || !to.value) {
    const now = new Date();
    to.value = hacLocalDay(now);
    from.value = hacLocalDay(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  }
}
const hacOtsQuery = () => new URLSearchParams([['from', 'hacOtsFrom'], ['to', 'hacOtsTo'], ['status', 'hacOtsStatus'], ['kind', 'hacOtsKind'], ['dept', 'hacOtsDept'], ['q', 'hacOtsQ']].map(([k, id]) => [k, document.getElementById(id).value.trim()]));
let hacOtSettleCfg = { payRate: 1, compBy: 'WEIGHTED', hoursPerDay: 8 };
const hacOtsVal = (cls, id) => document.querySelector(`.${cls}[data-id="${Number(id)}"]`)?.value;
const hacOtAmountCells = (r, action) => { const x = r.result || r.actual; if (!x || !(x.hours > 0)) return ['—', '—']; const a = r.status === 'SETTLED' ? { pay: r.settlement === 'PAY' ? x.weighted : r.payHours || 0, comp: r.compHours || 0, leave: r.leaveDays || 0 } : hacOtAmounts(x, action, hacOtSettleCfg); return [`<b class="text-teal-700">${hacNum(a.pay)} giờ</b>`, a.leave ? `<b class="text-amber-700">${hacNum(a.leave)} ngày phép</b>` : `<b class="text-amber-700">${hacNum(a.comp)} giờ</b>${r.status === 'SETTLED' && r.compExpiresOn ? `<br><span class="text-gray-600">hạn ${formatDateVN(r.compExpiresOn)}</span>` : ''}`]; };
// Đổi cách chốt trên một dòng: tính lại hai cột Vào Lương, Cộng Nghỉ Bù.
function redrawHacOtsRow(id) {
  const r = hacOtSettleRows.find(x => x.id === Number(id)), tr = document.querySelector(`tr[data-ots="${Number(id)}"]`); if (!r || !tr) return;
  hacOtAmountCells(r, hacOtsVal('hacOtsAct', id)).forEach((html, i) => { tr.querySelector(`[data-amount="${i}"]`).innerHTML = html; });
}
async function loadHacOtSettle() {
  const seq = ++hacOtSeq, body = document.getElementById('hacOtsBody'), empty = document.getElementById('hacOtsEmpty');
  empty.textContent = '⏳ Đang tải...';
  let d;
  try { d = await hacOtApi(`/settle?${hacOtsQuery()}`); } catch (err) { if (seq === hacOtSeq) { hacOtSettleRows = []; body.innerHTML = ''; empty.textContent = `⛔ ${err.message}`; updateHacOtsBar(); } return; }
  if (seq !== hacOtSeq) return;
  hacOtSettleRows = d.rows; hacOtSettleCan = d.canSettle; hacOtSettleCfg = d.settle;
  const deptEl = document.getElementById('hacOtsDept'), keep = deptEl.value, s = d.summary;
  deptEl.innerHTML = '<option value="">-- Tất cả --</option>' + d.depts.map(x => `<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join('');
  deptEl.value = keep;
  document.getElementById('hacOtsStats').innerHTML = hacStat('bg-amber-50', 'Chờ chốt', s.waiting) + hacStat('bg-gray-50', 'Chờ quản lý duyệt', s.pending) + hacStat('bg-green-50', 'Đã chốt vào lương', `${hacNum(s.pay)} giờ × hệ số`) + hacStat('bg-blue-50', 'Đã chốt nghỉ bù', `${hacNum(s.comp)} giờ`) + hacStat('bg-amber-50', 'Đã chốt cộng phép', `${hacNum(s.leave)} ngày`);
  empty.textContent = d.rows.length ? '' : 'Không có đơn nào khớp.';
  document.getElementById('hacOtsAll').checked = false;
  const clock = (day, m) => { if (m == null) return '—'; const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}${m >= 1440 ? ' (hôm sau)' : m < 0 ? ' (hôm trước)' : ''}`; };
  body.innerHTML = d.rows.map(r => {
    const x = r.result || r.actual, p = x?.presence, open = hacOtSettleCan && r.status === 'APPROVED' && r.over && !r.own, ok = open && x?.hours > 0;
    const actions = r.own && r.status === 'APPROVED' ? '<span class="text-gray-600">Đơn của bạn, người khác chốt</span>'
      : open ? `${ok ? hacOtBtn('settleHacOt', [r.id], 'bg-teal-600 text-white hover:bg-teal-700', '✅ Chốt') : ''} ${hacOtBtn('openHacOtManual', [r.id], 'bg-white border hover:bg-gray-50', '✍️ Sửa Giờ')} ${hacIsHolidayShift(r) ? '' : hacInfoBtn('OT', r.id, r)} ${hacOtBtn('settleHacOt', [r.id, 'REJECT'], 'bg-red-600 text-white hover:bg-red-700', '⛔', 'Từ chối')}`
        : r.status === 'APPROVED' ? '<span class="text-gray-600">Chưa qua giờ làm thêm</span>' : `${hacOtStatusChip(r)}<br>${escapeHtml(hacOtResultText(r))} ${r.status === 'SETTLED' && hacOtSettleCan && !r.own ? hacOtBtn('reopenHacOt', [r.id], 'bg-gray-200 text-gray-800 hover:bg-gray-300', '↩️ Mở Lại') : ''}`;
    const how = open ? `<select class="hacOtsAct border p-1 rounded bg-white" data-id="${r.id}" data-op-change="redrawHacOtsRow" data-arg0="${r.id}" aria-label="Cách chốt đơn ${escapeHtml(r.employeeCode)}">${Object.entries(HAC_OT_ACTIONS).map(([k, v]) => `<option value="${k}" ${k === r.defaultAction ? 'selected' : ''}>${v}</option>`).join('')}</select>` : r.status === 'SETTLED' ? HAC_OT_ACTIONS[r.settlement] : '—';
    const kind = hacIsHolidayShift(r) ? '<span class="text-gray-600">Tự lấy từ lịch ca</span>' : open ? `<select class="hacOtsCat border p-1 rounded bg-white" data-id="${r.id}" aria-label="Loại làm thêm của đơn ${escapeHtml(r.employeeCode)}">${Object.entries(HAC_OT_CATEGORY).map(([k, v]) => `<option value="${k}" ${k === (r.category || 'NORMAL') ? 'selected' : ''}>${v}</option>`).join('')}</select>` : hacOtCategory(r), amounts = hacOtAmountCells(r, r.defaultAction);
    return `<tr class="border-b hover:bg-gray-50 align-top" data-ots="${r.id}"><td class="p-2">${ok && !p?.odd && !p?.atShiftEnd ? `<input type="checkbox" class="hacOtsPick" value="${r.id}" data-op-change="updateHacOtsBar" aria-label="Chọn đơn ${escapeHtml(r.employeeCode)}">` : ''}</td>
      <td class="p-2"><b class="font-mono">${escapeHtml(r.employeeCode)}</b> ${escapeHtml(r.name)}<br><span class="text-gray-600">${escapeHtml(r.dept)}</span></td><td class="p-2 whitespace-nowrap">${hacDayLabel(r.workDate)}${hacIsHolidayShift(r) ? `<br>${hacChip('r', '🎉 Ca ngày lễ')}` : ''}</td>
      <td class="p-2 min-w-[9rem]">${hacOtRange(r)}${r.breakMinutes ? `<br><span class="text-gray-600">nghỉ ${r.breakMinutes} phút</span>` : ''}<br><span class="text-gray-600">${escapeHtml(r.content)}</span>${hacInfoBlock(r)}</td>
      <td class="p-2 whitespace-nowrap">${r.result?.manual ? `Nhập tay ${r.result.manual.startTime} – ${r.result.manual.endTime}` : p ? `${clock(r.workDate, p.from)} – ${clock(r.workDate, p.to)}` : '—'}</td>
      <td class="p-2">${x ? `${hacNum(x.hours)} giờ` : '—'}${(x?.warnings || []).map(w => `<br>${hacChip('a', escapeHtml(w))}`).join('')}</td><td class="p-2">${x ? hacOtRates(x.bands) : '—'}</td><td class="p-2 whitespace-nowrap" data-amount="0">${amounts[0]}</td><td class="p-2 whitespace-nowrap" data-amount="1">${amounts[1]}</td>
      <td class="p-2 space-y-1"><div>${kind}</div><div>${how}</div></td><td class="p-2 space-y-1">${actions} ${hacOtPrintBtn(r)}</td></tr>`;
  }).join('');
  updateHacOtsBar();
}
const hacOtsPicked = () => [...document.querySelectorAll('.hacOtsPick:checked')].map(el => Number(el.value));
function updateHacOtsBar() {
  const n = hacOtsPicked().length;
  document.getElementById('hacOtsBar').classList.toggle('hidden', !n);
  document.getElementById('hacOtsPicked').textContent = `Đã chọn ${n} đơn:`;
}
function toggleHacOtsAll() {
  const on = document.getElementById('hacOtsAll').checked;
  document.querySelectorAll('.hacOtsPick').forEach(el => { el.checked = on; });
  updateHacOtsBar();
}
async function runHacOtSettle(items, action, reason) {
  const errors = []; let done = 0;
  try {
    for (let i = 0; i < items.length; i += 100) {
      if (action !== 'REJECT' && !(await approvalAuthReady())) { if (!done) return false; break; } // mỗi lần xác thực dùng cho một lượt gửi
      const r = await hacOtApi('/settle', 'POST', { items: items.slice(i, i + 100), action, reason });
      done += r.done; errors.push(...r.failed);
    }
  } catch (err) { errors.push({ error: err.message }); }
  if (done) showApprovalToast(`✅ Đã xử lý ${done} đơn làm thêm.`);
  if (errors.length) alert(`⛔ ${errors.length} đơn chưa xử lý được:\n` + errors.slice(0, 10).map(e => { const row = hacOtSettleRows.find(r => r.id === e.id); return `${row ? `${row.employeeCode}, ${formatDateVN(row.workDate)}: ` : ''}${e.error}`; }).join('\n'));
  await loadHacOtSettle();
  return !errors.length;
}
async function settleHacOt(id, action) {
  const r = hacOtSettleRows.find(x => x.id === Number(id));
  if (!r) return;
  if (action === 'REJECT') {
    const reason = (prompt(`Lý do từ chối đơn của ${r.name}:`) || '').trim();
    if (reason) await runHacOtSettle([{ id: r.id }], action, reason);
    return;
  }
  const item = hacOtsItem(r.id), a = hacOtAmounts(r.actual, item.action, hacOtSettleCfg);
  if (confirm(`Chốt "${HAC_OT_ACTIONS[item.action]}" cho ${r.name}, ngày ${formatDateVN(r.workDate)}, ${hacNum(r.actual.hours)} giờ: ${[a.pay ? `tính lương ${hacNum(a.pay)} giờ` : '', a.comp ? `cộng nghỉ bù ${hacNum(a.comp)} giờ` : '', a.leave ? `cộng ${hacNum(a.leave)} ngày phép` : ''].filter(Boolean).join(', ')}?`)) await runHacOtSettle([item]);
}
const hacOtsItem = (id) => { const category = hacOtsVal('hacOtsCat', id); return { id: Number(id), action: hacOtsVal('hacOtsAct', id), ...(category ? { category } : {}) }; };
// Đổi cách chốt cho mọi đơn đang tick.
function setHacOtsPickedAction() {
  const el = document.getElementById('hacOtsBulkAct'), v = el.value; el.value = ''; if (!v) return;
  hacOtsPicked().forEach(id => { const s = document.querySelector(`.hacOtsAct[data-id="${id}"]`); if (s) { s.value = v; redrawHacOtsRow(id); } }); updateHacOtsBar();
}
async function settleHacOtPicked() {
  const items = hacOtsPicked().map(hacOtsItem), count = Object.entries(HAC_OT_ACTIONS).map(([k, v]) => [v, items.filter(x => x.action === k).length]).filter(([, n]) => n);
  if (items.length && confirm(`Chốt ${items.length} đơn đã chọn?\n${count.map(([v, n]) => `- ${v}: ${n} đơn`).join('\n')}`)) await runHacOtSettle(items);
}
function openHacOtManual(id) {
  const r = hacOtSettleRows.find(x => x.id === Number(id));
  if (!r) return;
  hacOtManualId = r.id;
  document.getElementById('hacOtmInfo').textContent = `${r.employeeCode} ${r.name}, ngày ${formatDateVN(r.workDate)}. Đăng ký ${hacOtRange(r)}. Giờ nhập phải nằm trong giờ đăng ký.`;
  document.getElementById('hacOtmFrom').value = r.startTime; document.getElementById('hacOtmTo').value = r.endTime;
  document.getElementById('hacOtmReason').value = ''; document.getElementById('hacOtmAction').value = hacOtsVal('hacOtsAct', r.id) || r.defaultAction || 'SPLIT';
  document.getElementById('hacOtManualModal').classList.remove('hidden');
}
function closeHacOtManual() { document.getElementById('hacOtManualModal').classList.add('hidden'); }
async function submitHacOtManual(e) {
  e.preventDefault();
  const val = (id) => document.getElementById(id).value.trim();
  if (await runHacOtSettle([{ ...hacOtsItem(hacOtManualId), action: val('hacOtmAction'), manual: { startTime: val('hacOtmFrom'), endTime: val('hacOtmTo'), reason: val('hacOtmReason') } }])) closeHacOtManual();
}
async function reopenHacOt(id) {
  if (!confirm('Mở lại đơn đã chốt này để chốt lại?')) return;
  try { await hacOtApi(`/${id}/reopen`, 'POST', {}); } catch (err) { alert('⛔ ' + err.message); }
  loadHacOtSettle();
}
async function exportHacOtSettle() {
  await downloadFileFromServerGet(`/api/overtime/settle?${hacOtsQuery()}&format=xlsx`, `LamThem_${document.getElementById('hacOtsFrom').value}_${document.getElementById('hacOtsTo').value}.xlsx`);
}

// ----- Quỹ nghỉ bù -----
let hacOtCompData = null;
async function loadHacOtComp() {
  const body = document.getElementById('hacOtCompBody'), empty = document.getElementById('hacOtCompEmpty');
  empty.textContent = '⏳ Đang tải...';
  let d;
  try { d = await hacOtApi('/comp'); } catch (err) { hacOtCompData = null; listFindHide('hacOtComp'); body.innerHTML = document.getElementById('hacOtCompFoot').innerHTML = ''; empty.textContent = `⛔ ${err.message}`; return; }
  hacOtCompData = d; drawHacOtComp();
}
function drawHacOtComp() {
  const d = hacOtCompData, body = document.getElementById('hacOtCompBody'), empty = document.getElementById('hacOtCompEmpty'); if (!d) return;
  const rows = listFindFilter('hacOtComp', d.rows, { ...HAC_FIND, draw: drawHacOtComp }); listFindSync('hacOtComp');
  const day = (n) => `${hacNum(n)} giờ<br><span class="font-normal text-gray-600">${hacNum(n / d.hoursPerDay)} ngày</span>`, cell = (n, cls = '') => `<td class="p-2 whitespace-nowrap ${n ? `font-bold ${cls}` : 'text-gray-600'}">${n ? day(n) : '0 giờ'}</td>`, other = d.rows.some(r => r.buckets.other), KEYS = ['thisMonth', 'nextMonth', 'stocktake', ...(other ? ['other'] : [])], sum = (f) => rows.reduce((s, r) => s + f(r), 0);
  document.getElementById('hacOtCompHead').innerHTML = ['Nhân Viên', `Hạn Trong Tháng Này<br>(đến ${formatDateVN(d.ends.thisMonth)})`, `Hạn Đến Tháng Sau<br>(đến ${formatDateVN(d.ends.nextMonth)})`, `Hạn Đến Tháng ${d.stocktakeMonth}<br>(kiểm kê)`, ...(other ? ['Hạn Khác'] : []), 'Tổng Còn Lại', 'Đã Cộng', 'Đã Nghỉ', 'Hết Hạn', 'Chi Tiết'].map(t => `<th class="p-2 text-left">${t}</th>`).join('');
  empty.textContent = rows.length ? '' : d.rows.length ? HAC_NO_MATCH : 'Chưa có ai có giờ nghỉ bù.';
  body.innerHTML = rows.map(r => `<tr class="border-b align-top"><td class="p-2"><b class="font-mono">${escapeHtml(r.employeeCode)}</b> ${escapeHtml(r.name)}<br><span class="text-gray-600">${escapeHtml(r.dept)}</span></td>${KEYS.map(k => (k === 'stocktake' && r.buckets.dues?.length > 1 ? `<td class="p-2 whitespace-nowrap">${r.buckets.dues.map(x => `<b>${hacNum(x.hours)} giờ</b> <span class="text-gray-600">đến ${formatDateVN(x.expiresOn)}</span>`).join('<br>')}</td>` : cell(r.buckets[k], k === 'thisMonth' ? 'text-amber-700' : ''))).join('')}
      <td class="p-2 font-bold">${day(r.left)}${r.shortfall ? ` ${hacChip('r', `Nghỉ quá ${hacNum(r.shortfall)} giờ`)}` : ''}</td><td class="p-2">${hacNum(r.credited)} giờ</td><td class="p-2">${hacNum(r.used)} giờ</td><td class="p-2">${hacNum(r.expired)} giờ</td>
      <td class="p-2"><details><summary class="cursor-pointer font-bold text-teal-700">Xem ${r.lines.length} dòng</summary><ul class="mt-1 space-y-1">${r.lines.map(l => `<li>${formatDateVN(l.day)}: ${escapeHtml(l.text)} <b class="${l.hours < 0 ? 'text-red-700' : 'text-green-700'}">${l.hours < 0 ? '−' : '+'} ${hacNum(Math.abs(l.hours))} giờ</b>${l.expiresOn ? ` <span class="text-gray-600">hạn ${formatDateVN(l.expiresOn)}</span>` : ''}</li>`).join('')}</ul></details></td></tr>`).join('');
  document.getElementById('hacOtCompFoot').innerHTML = (rows.length > 1 ? `<tr class="bg-gray-50 font-bold"><td class="p-2">Tổng ${rows.length} người</td>${KEYS.map(k => cell(sum(r => r.buckets[k]))).join('')}<td class="p-2">${day(sum(r => r.left))}</td><td class="p-2">${hacNum(sum(r => r.credited))} giờ</td><td class="p-2">${hacNum(sum(r => r.used))} giờ</td><td class="p-2">${hacNum(sum(r => r.expired))} giờ</td><td></td></tr>` : '');
}
async function exportHacOtComp() { await downloadFileFromServerGet('/api/overtime/comp?format=xlsx', 'QuyNghiBu.xlsx'); }

// ----- Cấu hình hệ số -----
const HAC_OTC_FIELDS = { maxHoursMonth: 'hacOtcMonth', maxHoursYear: 'hacOtcYear', minMinutes: 'hacOtcMin', lateDays: 'hacOtcLate', compMonths: 'hacOtcExpire', stocktakeMonth: 'hacOtcStocktake', settleDefault: 'hacOtcSettle', payRate: 'hacOtcPayRate', compBy: 'hacOtcBy', storeRest: 'hacOtcStore' };
async function loadHacOtConfig() {
  try { hacOtConfig = await hacOtApi('/config'); } catch (err) { hacOtConfig = null; setHacOtcMsg(false, err.message); return; }
  Object.entries(HAC_OTC_FIELDS).forEach(([k, id]) => { document.getElementById(id).value = hacOtConfig.config[k]; });
  setHacOtcMsg(true, hacOtConfig.canEdit ? '' : 'Bạn chỉ xem được, cần quyền Quản Lý Công/Phép để sửa.');
  renderHacOtRules(hacOtConfig.config.rules); drawHacOtcSample();
}
// Ví dụ chia lương và nghỉ bù theo hệ số đang nhập, và hạn dùng của tháng này.
function drawHacOtcSample() {
  if (!hacOtConfig) return;
  const v = (id) => Number(document.getElementById(id).value), payRate = v('hacOtcPayRate') || 1, months = v('hacOtcExpire'), march = v('hacOtcStocktake'), split = document.getElementById('hacOtcSettle').value === 'SPLIT', now = new Date(), end = (y, m) => formatDateVN(hacLocalDay(new Date(y, m, 0)));
  const line = (label, day, hours, at) => { const hit = readHacOtRules().filter(r => r.dayType === day && !r.effectiveFrom && (r.from < r.to || r.to === '00:00' ? at >= r.from && (at < r.to || r.to === '24:00') : at >= r.from || at < r.to)), rate = Math.max(0, ...hit.map(r => Number(r.rate) || 0)); if (!rate) return ''; const a = hacOtAmounts({ hours: hours, weighted: hours * rate, bands: [{ minutes: hours * 60, rate }] }, document.getElementById('hacOtcSettle').value, { payRate, compBy: document.getElementById('hacOtcBy').value, hoursPerDay: 8 }); return `<tr class="border-b">${[label, hacNum(rate), `${hours} giờ`, `<b>${hacNum(a.pay)} giờ</b>`, a.leave ? `<b>${hacNum(a.leave)} ngày phép</b>` : `<b>${hacNum(a.comp)} giờ</b>${split && a.comp ? ` = ${hours} × ${hacNum(rate - Math.min(rate, payRate))}` : ''}`].map(x => `<td class="p-1.5">${x}</td>`).join('')}</tr>`; };
  document.getElementById('hacOtcSample').innerHTML = line('Sau giờ làm việc, ngày thường', 'WORKDAY', 4, '18:00') + line('Buổi đêm ngày thường', 'WORKDAY', 4, '23:00') + line('Thứ 7', 'SATURDAY', 8, '09:00') + line('Chủ nhật, ngày nghỉ', 'REST', 8, '09:00') + line('Ngày lễ', 'HOLIDAY', 8, '09:00');
  document.getElementById('hacOtcDue').innerHTML = `Làm thêm thường trong tháng này: ${months > 0 ? `dùng đến hết <b>${end(now.getFullYear(), now.getMonth() + months)}</b>` : '<b>không hết hạn</b>'}. Làm thêm kiểm kê trong năm nay: dùng đến hết <b>${end(now.getFullYear() + 1, march || 3)}</b>.`;
}
function setHacOtcMsg(ok, text) { const el = document.getElementById('hacOtcMsg'); el.textContent = text; el.className = `font-semibold ${ok ? 'text-green-700' : 'text-red-700'}`; }
function renderHacOtRules(rules) {
  const off = hacOtConfig?.canEdit ? '' : 'disabled', cls = 'border p-1.5 rounded bg-white';
  document.getElementById('hacOtcAdd').classList.toggle('hidden', !!off); document.getElementById('hacOtcSave').classList.toggle('hidden', !!off);
  document.getElementById('hacOtcBody').innerHTML = rules.map((r, i) => `<tr class="border-b" data-ot-rule><td class="p-1.5"><select data-k="dayType" ${off} aria-label="Loại ngày" class="${cls}">${Object.entries(hacOtConfig.dayTypes).map(([k, v]) => `<option value="${k}" ${k === r.dayType ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')}</select></td>
    <td class="p-1.5"><input type="time" data-k="from" value="${escapeHtml(r.from)}" ${off} required aria-label="Từ giờ" class="${cls}"></td><td class="p-1.5"><input type="time" data-k="to" value="${escapeHtml(r.to === '24:00' ? '00:00' : r.to)}" ${off} required aria-label="Đến giờ" class="${cls}"></td>
    <td class="p-1.5"><input type="number" data-k="rate" value="${escapeHtml(String(r.rate))}" min="1" max="10" step="0.05" ${off} required aria-label="Hệ số" class="${cls} w-20"></td><td class="p-1.5"><input type="date" data-k="effectiveFrom" value="${escapeHtml(r.effectiveFrom || '')}" ${off} aria-label="Áp dụng từ ngày" class="${cls}"></td>
    <td class="p-1.5">${off ? '' : hacOtBtn('removeHacOtRule', [i], 'bg-gray-200 text-gray-800 hover:bg-gray-300', '🗑️ Xoá')}</td></tr>`).join('');
}
const readHacOtRules = () => [...document.querySelectorAll('[data-ot-rule]')].map(tr => { const v = (k) => tr.querySelector(`[data-k="${k}"]`).value; return { dayType: v('dayType'), from: v('from'), to: v('to') === '00:00' ? '24:00' : v('to'), rate: v('rate'), effectiveFrom: v('effectiveFrom') }; });
function addHacOtRule() { if (hacOtConfig) renderHacOtRules([...readHacOtRules(), { dayType: 'WORKDAY', from: '00:00', to: '24:00', rate: 1.5, effectiveFrom: '' }]); }
function removeHacOtRule(i) { renderHacOtRules(readHacOtRules().filter((_, n) => n !== Number(i))); }
async function saveHacOtConfig(e) {
  e.preventDefault();
  if (!hacOtConfig) return;
  try {
    const { config } = await hacOtApi('/config', 'PUT', { rules: readHacOtRules(), ...Object.fromEntries(Object.entries(HAC_OTC_FIELDS).map(([k, id]) => [k, document.getElementById(id).value])) });
    hacOtConfig.config = config; renderHacOtRules(config.rules); drawHacOtcSample(); setHacOtcMsg(true, '✅ Đã lưu.');
  } catch (err) { setHacOtcMsg(false, `⛔ ${err.message}`); }
}

// ----- Phiếu in -----
const hacLeavePrintBtn = (r) => hacOtBtn('viewHacLeaveSlip', [r.id], 'bg-white border hover:bg-gray-50', '🖨️ In Phiếu');
function buildHacLeaveSlipHTML(r) {
  const row = (l, v) => (v ? `<tr><td class="as-label">${l}</td><td>${v}</td></tr>` : ''), log = r.approval?.log || [], waiting = r.status === 'PENDING', no = r.status === 'REJECTED';
  const who = (DB.users || []).find(u => u.username === r.creator), name = r.employeeName || who?.name || r.creatorName || '';
  const passed = log.length ? log.map((x, i) => ({ role: x.step ? `Duyệt Bước ${i + 1}` : 'Nhân Sự', name: x.name, username: x.by, stamp: '✅ ĐÃ DUYỆT', at: x.at, hash: x.hash })) : r.status === 'APPROVED' ? [{ role: 'Người Duyệt', name: r.approverName, username: r.approverUsername, stamp: '✅ ĐÃ DUYỆT', at: r.decidedAt || ' ', hash: r.eSigns?.at(-1)?.hash }] : [];
  return buildApprovalSlipShellHTML({
    formCode: 'Nhân Sự — Công & Phép', title: 'Đơn Xin Nghỉ',
    approvedNote: { PENDING: '⏳ Đang chờ duyệt', APPROVED: '✅ Đã duyệt', REJECTED: '⛔ Đã từ chối', CANCELLED: '🚫 Đơn đã huỷ' }[r.status] || '',
    bodyHTML: `<table class="as-field-table">
      ${row('Mã phiếu:', `NP-${r.id}`)}${row('Nhân viên:', `${escapeHtml(r.employeeCode)} — ${escapeHtml(name)}`)}${row('Chức danh, đơn vị:', escapeHtml([r.employeeJobTitle || getUserJobTitle(r.creator), r.employeeDept || who?.dept].filter(Boolean).join(' — ')))}
      ${row('Loại nghỉ:', escapeHtml(hacLeaveName(r)))}${row('Nguồn:', r.source === 'EXPLAIN' ? 'Từ giải trình công' : '')}${row('Thời gian nghỉ:', r.fromDate === r.toDate ? `Ngày ${formatDateVN(r.fromDate)}` : `Từ ngày ${formatDateVN(r.fromDate)} đến ngày ${formatDateVN(r.toDate)}`)}${row('Khung giờ:', r.startTime ? escapeHtml(`${r.startTime} – ${r.endTime}`) : '')}${row('Số ngày:', `${hacNum(r.daysCount)}${r.dayReview ? ` (Nhân Sự xác nhận lại, đơn ban đầu ${hacNum(r.dayReview.before)} ngày: ${escapeHtml(r.dayReview.reason)})` : ''}`)}
      ${row('Lý do:', escapeHtml(r.reason || ''))}${row('Giấy tờ kèm theo:', (r.files || []).map(f => escapeHtml(f.fileName)).join('<br>'))}${row('Yêu cầu bổ sung:', hacInfoLines(r).join('<br>'))}${no ? row('Lý do từ chối:', escapeHtml(r.rejectReason || '')) : ''}</table>`,
    requesterRoleLabel: 'Người Xin Nghỉ', requesterName: name, requesterUsername: r.creator, requesterTime: `Gửi lúc: ${escapeHtml(r.createdAt || '')}`,
    signatureColumnsHTML: [...passed, ...(no ? [{ role: 'Người Duyệt', name: r.approverName, username: r.approverUsername, stamp: 'TỪ CHỐI', at: r.decidedAt || ' ' }] : waiting ? [{ role: r.waitingHr ? 'Nhân Sự' : 'Người Duyệt', name: r.waitingFor && !r.waitingFor.includes(',') && !r.waitingHr ? r.waitingFor : '', wait: 'Chờ duyệt' }] : [])].map(eSignColumnHTML).join(''),
    footerNote: 'Phiếu được lập và ký điện tử trên Hệ thống HCRC Workspace.'
  });
}
function viewHacLeaveSlip(id) {
  const r = (DB.leaveRequests || []).find(x => x.id === Number(id)); if (!r) return;
  document.getElementById('viewModalTitle').innerText = `🌴 Đơn Xin Nghỉ — ${r.employeeName || r.employeeCode}`;
  document.getElementById('viewModalSub').innerText = hacLeaveName(r); document.getElementById('viewModalFooterInfo').innerText = '';
  document.getElementById('viewModalContent').innerHTML = buildHacLeaveSlipHTML(r); document.getElementById('viewDocModal').classList.remove('hidden');
}
function buildHacOvertimeSlipHTML(r) {
  const x = r.result || r.actual || r.planned, row = (l, v) => `<tr><td class="as-label">${l}</td><td>${v}</td></tr>`;
  const sign = (role, name, username, stamp, at, wait, hash) => eSignColumnHTML({ role, name: stamp ? name : '', username, stamp, at: stamp ? at || ' ' : '', wait, hash }), settled = r.eSigns?.at(-1);
  const managerNo = r.status === 'REJECTED' && r.rejectedBy !== 'HR', hrDone = r.status === 'SETTLED' || (r.status === 'REJECTED' && r.rejectedBy === 'HR');
  return buildApprovalSlipShellHTML({
    formCode: 'Nhân Sự — Công & Phép', title: hacIsHolidayShift(r) ? 'Phiếu Làm Ca Ngày Lễ' : 'Phiếu Đăng Ký Làm Thêm Giờ',
    approvedNote: { PENDING: '⏳ Đang chờ quản lý duyệt', APPROVED: '⏳ Chờ Nhân Sự chốt', SETTLED: '✅ Nhân Sự đã chốt', REJECTED: '⛔ Đã từ chối', CANCELLED: '🚫 Đơn đã huỷ' }[r.status] || '',
    bodyHTML: `<table class="as-field-table">
      ${row('Mã phiếu:', `LT-${r.id}`)}${row('Nhân viên:', `${escapeHtml(r.employeeCode)} — ${escapeHtml(r.name)}`)}${row('Chức danh, đơn vị:', escapeHtml([r.jobTitle, r.dept].filter(Boolean).join(' — ')))}
      ${row('Ngày làm thêm:', hacDayLabel(r.workDate))}${row('Giờ đăng ký:', `${hacOtRange(r)}${r.breakMinutes ? `, nghỉ giữa giờ ${r.breakMinutes} phút` : ''}`)}${hacIsHolidayShift(r) ? '' : row('Loại làm thêm:', hacOtCategory(r))}${row('Lý do làm thêm:', escapeHtml(r.content))}</table>
      <div class="as-section-title">${r.result ? 'Kết Quả Nhân Sự Chốt' : 'Số Giờ Dự Kiến'}</div>
      <table class="as-items-table"><thead><tr><th>Loại ngày</th><th>Số giờ</th><th>Hệ số</th><th>Giờ quy đổi</th></tr></thead><tbody>${(x?.bands || []).map(b => `<tr><td>${HAC_OT_DAY_TYPES[b.dayType] || ''}</td><td class="as-items-center">${hacNum(b.minutes / 60)}</td><td class="as-items-center">× ${hacNum(b.rate)}</td><td class="as-items-center">${hacNum(b.minutes * b.rate / 60)}</td></tr>`).join('')}
        <tr><td><b>Tổng cộng</b></td><td class="as-items-center"><b>${hacNum(x?.hours)}</b></td><td></td><td class="as-items-center"><b>${hacNum(x?.weighted)}</b></td></tr></tbody></table>
      <table class="as-field-table">${r.result?.manual ? row('Giờ thực tế nhập tay:', `${r.result.manual.startTime} – ${r.result.manual.endTime} (${escapeHtml(r.result.manual.reason)})`) : ''}${r.status === 'SETTLED' ? row('Hình thức:', escapeHtml(hacOtResultText(r))) : ''}${r.status === 'REJECTED' ? row('Lý do từ chối:', escapeHtml(r.rejectReason || '')) : ''}</table>`,
    requesterRoleLabel: 'Người Đăng Ký', requesterName: r.name, requesterUsername: r.creator, requesterTime: `Gửi lúc: ${escapeHtml(r.createdAt || '')}`,
    signatureColumnsHTML: (r.approval?.log?.length ? r.approval.log.map((x, i) => sign(`Duyệt Bước ${i + 1}`, x.name, x.by, '✅ ĐÃ DUYỆT', x.at, '', x.hash)).join('') + (managerNo ? sign('Người Duyệt', r.managerName, r.managerUsername, 'TỪ CHỐI', r.managerAt) : r.status === 'PENDING' ? sign('Người Duyệt', r.managerName, '', '', '', 'Chờ duyệt') : '') : sign('Người Duyệt', r.managerName, r.managerUsername, r.managerAt ? (managerNo ? 'TỪ CHỐI' : '✅ ĐÃ DUYỆT') : '', r.managerAt, 'Chờ duyệt')) + sign('Nhân Sự', r.settledByName, r.settledBy, hrDone ? (r.status === 'SETTLED' ? '✅ ĐÃ CHỐT' : 'TỪ CHỐI') : '', r.settledAt, 'Chờ chốt', r.status === 'SETTLED' ? settled?.hash : ''),
    footerNote: 'Phiếu được lập và ký điện tử trên Hệ thống HCRC Workspace.'
  });
}
function viewHacOvertimeSlip(id) {
  const r = [...hacOtSettleRows, ...(hacOtPending || []), ...(hacOtSelf?.requests || [])].find(x => x.id === Number(id));
  if (!r) return;
  document.getElementById('viewModalTitle').innerText = `⏱️ Phiếu Làm Thêm — ${r.name}`;
  document.getElementById('viewModalSub').innerText = `Ngày ${formatDateVN(r.workDate)}, ${hacOtRange(r)}`;
  document.getElementById('viewModalFooterInfo').innerText = hacOtResultText(r);
  document.getElementById('viewModalContent').innerHTML = buildHacOvertimeSlipHTML(r);
  document.getElementById('viewDocModal').classList.remove('hidden');
}
