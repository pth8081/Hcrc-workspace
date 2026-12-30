// ==========================================
// MODULE BÁO CÁO QUẢN TRỊ (REPORTS MODULE)
// ==========================================

// parseVNDateTime() da chuyen sang core.js (Ha tang: nap module theo cum, dot 7) - isInDateRange()
// (core.js, dung chung cho bo loc khoang ngay o HAU HET module) va nhieu noi khac goi thang ham nay.

function formatHoursLabel(h) {
  if (h === null || h === undefined) return 'Chưa có dữ liệu';
  if (h < 24) return `${h.toFixed(1)} giờ`;
  return `${(h / 24).toFixed(1)} ngày`;
}

// Thẻ số chung cho module CHỈ khai báo extraRows() (tóm tắt phục vụ Xuất Excel) mà CHƯA có renderExtra()
// riêng (VD checklist/muaHang) — trước đây renderModuleReport() chỉ gọi config.renderExtra khi dựng
// extraHTML, nên 2 số liệu tóm tắt này (Đã nộp Đạt/Chưa đạt, Tổng Doanh Số/Chiết Khấu) CHỈ tới được file
// Excel xuất ra, không hề hiện trên màn hình — vi phạm đúng yêu cầu "thông tin chính xác, rõ ràng" của
// 1 dashboard thật. Value đã format sẵn (string, VD "1.234.567đ") thì giữ nguyên, số thô thì tự
// toLocaleString('vi-VN').
function renderGenericExtraRowsHTML(rows) {
  if (!rows || !rows.length) return '';
  return `
    <div class="bg-white p-4 rounded border">
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-center">
        ${rows.map(([label, value]) => `
          <div class="bg-sky-50 border border-sky-200 rounded p-3">
            <div class="font-bold text-sky-700">${typeof value === 'number' ? value.toLocaleString('vi-VN') : escapeHtml(String(value))}</div>
            <div class="text-[11px] text-gray-500 mt-1">${escapeHtml(label)}</div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

// Thanh tỷ lệ ngang dùng chung cho mọi báo cáo — không cần thêm thư viện biểu đồ ngoài, giữ trang nhẹ.
function buildStatBarHTML(label, value, max, colorClass) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return `
    <div>
      <div class="flex justify-between mb-0.5 text-xs"><span class="font-semibold text-gray-700">${escapeHtml(label)}</span><span class="font-bold text-gray-800">${(value || 0).toLocaleString('vi-VN')}</span></div>
      <div class="w-full bg-gray-100 rounded h-2.5 overflow-hidden"><div class="${colorClass} h-2.5 rounded" data-style="width:${pct}%"></div></div>
    </div>
  `;
}

// Thống kê dùng chung cho 4 module có luồng phê duyệt nhiều bước (Tài liệu/Văn bản trình/Xe/Văn
// phòng) — đều có chung cấu trúc {status, dept, createdAt, history[]}. Trả về số lượng theo trạng
// thái/phòng ban + thời gian xử lý trung bình mỗi bước và mỗi hồ sơ hoàn tất (tính từ history[]).
function computeApprovalStats(records, deptFilter, fromDate, toDate) {
  const filtered = records.filter(r =>
    (!deptFilter || r.dept === deptFilter) && isInDateRange(r.createdAt, fromDate, toDate)
  );

  const stats = { total: filtered.length, pending: 0, approved: 0, rejected: 0, byDept: {} };
  const stepDurationsHours = [];
  const completionDurationsHours = [];

  filtered.forEach(r => {
    if (r.status === 'PENDING') stats.pending++;
    else if (r.status === 'APPROVED') stats.approved++;
    else if (r.status === 'REJECTED') stats.rejected++;

    stats.byDept[r.dept] = (stats.byDept[r.dept] || 0) + 1;

    const created = parseVNDateTime(r.createdAt);
    let prevTime = created;
    (r.history || []).forEach(h => {
      if (h.action !== 'APPROVED' && h.action !== 'REJECTED') return;
      const t = parseVNDateTime(h.time);
      if (prevTime && t && t >= prevTime) stepDurationsHours.push((t - prevTime) / 3600000);
      prevTime = t || prevTime;
    });

    if ((r.status === 'APPROVED' || r.status === 'REJECTED') && created) {
      const finalEntry = [...(r.history || [])].reverse().find(h => h.action === 'APPROVED' || h.action === 'REJECTED');
      const finalTime = finalEntry ? parseVNDateTime(finalEntry.time) : null;
      if (finalTime && finalTime >= created) completionDurationsHours.push((finalTime - created) / 3600000);
    }
  });

  const avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  stats.avgStepHours = avg(stepDurationsHours);
  stats.avgCompletionHours = avg(completionDurationsHours);
  return stats;
}

function resetReportsFilters() {
  document.getElementById('reportsFromDate').value = '';
  document.getElementById('reportsToDate').value = '';
  document.getElementById('reportsDeptFilter').value = '';
  reportsUniformCheckedStores = new Set(DB.stores || []); // Đồng Phục: về lại "chọn hết" (không giới hạn)
  if (getActiveReportLeafKey() === 'uniform') renderUniformReportStoreCheckboxes();
  renderReports();
}

// Báo Cáo — 1 module ngoài duy nhất, bên trong đào dần theo đúng cấu trúc thật của BUSINESS_MODULES:
// chọn "Tổng Hợp" (đa chiều, xếp đầu) hoặc 1 module lớn → module lớn nào có "children" (module con
// thật, vd Hành Chính/Tổng Hợp) thì hiện thêm 1 hàng chọn cấp 2 để vào đúng màn báo cáo module con đó.
// Module không có children vào thẳng màn báo cáo, không qua bước thừa (khớp yêu cầu: module 1 màn thì
// không cần "chọn tab" giả). Đợt này đào tới đúng cấp "module con" — CHƯA đào tiếp xuống từng tab/sub-
// tab bên trong 1 module con (vd Đồng Phục Kỳ Cấp Phát/Điều Chuyển Kho vẫn gộp 1 báo cáo như cũ) vì cần
// kiểm chứng thêm field dữ liệu riêng từng tab trước khi tách an toàn — làm tiếp ở đợt sau nếu cần.
let reportsNavL1 = 'SUMMARY';
let reportsNavL2 = null;
const REPORT_NAV_TREE = [
  { key: 'SUMMARY', label: '📊 Tổng Hợp' },
  { key: 'doc', label: '📂 Tài Liệu' },
  { key: 'submission', label: '📜 Văn Bản Trình' },
  { key: 'task', label: '✅ Công Việc' },
  { key: 'contract', label: '📄 Hợp Đồng' },
  { key: 'minutes', label: '📝 Biên Bản Họp' },
  // Gap-fill (đợt rà soát chuyên sâu 9/2026, mức Trung bình): itPriceApproval/itServiceRenewal CÓ luồng
  // tạo/duyệt hồ sơ thật (itPriceApprovals/itServiceRenewals) nhưng trước đây hoàn toàn vắng mặt ở Báo
  // Cáo dù đúng quy tắc CLAUDE.md phải thêm. Đổi node lá 'itSupport' cũ thành node cha có 3 con — 2 key
  // mới (itPriceApproval/itServiceRenewal) KHÔNG có trong BUSINESS_MODULES (không có checkbox module-
  // access riêng), cùng khuôn 'payment'/'budget' dưới node 'office' — an toàn vì dữ liệu client nhận
  // được (REPORT_QUERY_CONFIGS.itPriceApprovals/itServiceRenewals, routes/reports.js) đã lọc đúng phạm
  // vi xem THẬT (canViewItPriceApproval()/filterItServiceRenewalsForUser()) trước khi tới đây.
  {
    key: 'itSupportGroup', label: '🖥️ Hỗ Trợ IT', children: [
      { key: 'itSupport', label: '🖥️ Phiếu Hỗ Trợ' },
      { key: 'itPriceApproval', label: '💲 Phê Duyệt Giá' },
      { key: 'itServiceRenewal', label: '🔄 Gia Hạn Dịch Vụ' }
    ]
  },
  { key: 'periodicReport', label: '📅 Báo Cáo Định Kỳ' },
  { key: 'internal', label: '📣 Truyền Thông Nội Bộ' },
  // Gap-fill Đào Tạo/Tuyển Dụng/Thăng Tiến (đợt rà soát chuyên sâu mới, mức Trung bình): 3 nhóm dưới đây
  // đều thuộc module con "internal" (Truyền Thông Nội Bộ, cùng moduleAccess key với leaf "internal" ngay
  // trên) — có luồng tạo/duyệt hồ sơ thật (đã tồn tại lâu ở module-internalcomms-daotao.js) nhưng trước
  // đây hoàn toàn vắng mặt ở Báo Cáo dù đúng quy tắc CLAUDE.md phải thêm. 12 collection tách thành 3
  // nhóm nav theo đúng 3 sub-tab thật của module Truyền Thông Nội Bộ (Đào Tạo/Tuyển Dụng/Thăng Tiến+Hội
  // Nhập) — mỗi leaf key KHÔNG có trong BUSINESS_MODULES (không có checkbox module-access riêng, cùng
  // khuôn 'payment'/'budget' dưới node 'office'), dữ liệu client nhận được đã lọc đúng phạm vi xem THẬT
  // (REPORT_QUERY_CONFIGS tương ứng ở routes/reports.js) trước khi tới đây.
  {
    key: 'trainingGroup', label: '🎓 Đào Tạo', children: [
      { key: 'trainingClasses', label: '📚 Lớp Học' },
      { key: 'trainingRegistrations', label: '📝 Đăng Ký Lớp' },
      { key: 'trainingTests', label: '❓ Ngân Hàng Câu Hỏi' },
      { key: 'trainingTestSubmissions', label: '✅ Bài Làm / Kết Quả' },
      { key: 'trainingCourses', label: '📘 Chương Trình Đào Tạo' },
      { key: 'trainingPlans', label: '🗓️ Kế Hoạch Đào Tạo' }
    ]
  },
  {
    key: 'recruitmentGroup', label: '📢 Tuyển Dụng', children: [
      { key: 'recruitmentJobs', label: '📋 Tin Tuyển Dụng' },
      { key: 'recruitmentReferrals', label: '🤝 Giới Thiệu Ứng Viên' }
    ]
  },
  {
    key: 'careerGroup', label: '🚀 Thăng Tiến & Hội Nhập', children: [
      { key: 'careerPaths', label: '🪜 Lộ Trình Thăng Tiến (Danh Mục)' },
      { key: 'careerPathConfirmations', label: '✔️ Xác Nhận Hoàn Thành' },
      { key: 'onboardingPaths', label: '🆕 Lộ Trình Tân Binh (Danh Mục)' },
      { key: 'onboardingProgress', label: '📈 Tiến Độ Tân Binh' }
    ]
  },
  {
    key: 'hanhchinh', label: '🏢 Hành Chính', children: [
      { key: 'meeting', label: '📅 Phòng Họp' },
      { key: 'car', label: '🚗 Đăng Ký Xe' },
      { key: 'vpp', label: '🖇️ Văn Phòng Phẩm' },
      { key: 'uniform', label: '👕 Đồng Phục' },
      { key: 'license', label: '🪪 Giấy Phép' }
    ]
  },
  {
    key: 'office', label: '🛒 Tổng Hợp', children: [
      { key: 'office', label: '🛒 Mua Bán/Sửa Chữa' },
      { key: 'payment', label: '💰 Thanh Toán' },
      { key: 'budget', label: '📊 Ngân Sách' }
    ]
  },
  // Gap-fill (rà soát "module còn thiếu trong Báo Cáo"): Nhân Sự/Vận Hành trước đây HOÀN TOÀN vắng mặt
  // khỏi Báo Cáo tổng hợp dù đã là module thật trong BUSINESS_MODULES từ lâu. Nhóm B đã xác nhận với
  // người dùng: CHỈ thêm 3 phần dữ liệu KHÔNG thuộc nhóm cực nhạy cảm (employeeProfiles/laborContracts/
  // payslips/attendanceRecords — vẫn CHẶN HẲN khỏi GET /api/data từ các đợt vá bảo mật trước, không đưa
  // vào Báo Cáo theo khuôn DB.<collection> chung này được — cần thiết kế route thống kê riêng nếu làm
  // sau). "hr"/"hrLifecycle" đều là key BUSINESS_MODULES THẬT (đã có sẵn checkbox module-access riêng)
  // nên isReportNavNodeVisible()/L2 filter tự gác đúng theo đúng quyền hiện có, không cần sửa gì thêm ở
  // 2 hàm đó — đúng nguyên tắc "vẫn phân quyền theo module như hiện tại, không thêm lớp quyền mới".
  // leaveRequest/shiftSwapRequest (gap-fill, đợt rà soát chuyên sâu lần 2 trước go-live, mức Trung Bình
  // — Agent 6): 2 collection Công & Phép có luồng tạo/duyệt hồ sơ thật nhưng trước đây vắng mặt ở Báo
  // Cáo. employeeProfiles/laborContracts/payslips/attendanceRecords vẫn KHÔNG đưa vào (đúng ngoại lệ đã
  // nêu ở CLAUDE.md — nhóm cực nhạy cảm, cần route thống kê riêng nếu làm sau); leaveRequests/
  // shiftSwapRequests KHÔNG thuộc nhóm đó (vẫn qua GET /api/data/lazy/attendance, lọc đúng quyền xem
  // thật — filterLeaveRequestsForUser()/filterShiftSwapRequestsForUser(), lib/recordViewScope.js) nên
  // dùng khuôn DB.<collection> bình thường như mọi entry khác.
  {
    key: 'hr', label: '👤 Nhân Sự', children: [
      { key: 'hr', label: '🤝 HCRC Đồng Hành' },
      { key: 'hrLifecycle', label: '🆕 Onboarding / Offboarding' },
      { key: 'leaveRequest', label: '🏖️ Nghỉ Phép' },
      { key: 'shiftSwapRequest', label: '🔄 Đổi Ca' }
    ]
  },
  // "vanHanh" là key BUSINESS_MODULES THẬT (module-access checkbox riêng); "operationStoreOpen"/
  // "operationRepair" là 2 leaf CHỈ tồn tại trong Báo Cáo (không có checkbox module-access riêng —
  // Vận Hành gác 3 luồng bằng 3 quyền operationOrderCreate/operationStoreOpenCreate/operationRepairCreate
  // + dữ liệu đã được lọc đúng phạm vi TRƯỚC khi tới client qua filterOperationStoreOpeningsForUser()/
  // filterOperationRepairsForUser(), xem lib/recordViewScope.js) — mirror ĐÚNG khuôn "payment"/"budget"
  // dưới node "office" ở trên (leaf phụ dùng key không có trong BUSINESS_MODULES, mặc định hasModuleAccess()
  // trả true, an toàn vì dữ liệu client nhận được đã lọc sẵn theo quyền xem thật). Node cha "Vận Hành"
  // vẫn ẩn đúng cho người bị tắt hẳn module (còn ít nhất 1 child = "vanHanh", key thật, tự gác đúng).
  {
    key: 'vanHanh', label: '🛠️ Vận Hành', children: [
      { key: 'vanHanh', label: '📦 Đơn Hàng' },
      { key: 'operationStoreOpen', label: '🏬 Mở Mới Siêu Thị' },
      { key: 'operationRepair', label: '🔧 Sửa Chữa Siêu Thị' },
      // Checklist Đánh Giá Siêu Thị (v23.29) — module ĐỘC LẬP HOÀN TOÀN về dữ liệu/quyền (không dùng
      // chung gì với Vận Hành), gộp chung nhóm nav này chỉ vì cùng nằm dưới dropdown sidebar "⚙️ Vận
      // Hành ▾" (thuần UI, xem mục 4.7 tài liệu). Quyền hiện tab MẶC ĐỊNH = checklistReportView (xem
      // REPORT_KEY_ACCESS_FN ở isReportKeyVisible() trên), KHÔNG PHẢI hasModuleAccess() phẳng như 3 leaf
      // còn lại — cố tình chặt hơn vì đây là dữ liệu đánh giá/VSATTP của siêu thị.
      { key: 'checklist', label: '✅ Checklist Đánh Giá Siêu Thị' },
      // "Kiểm Soát Hàng Hóa" (Phase 1 MVP, 11/2026) — cùng khuôn checklist ngay trên: dữ liệu client nhận
      // được đã lọc đúng phạm vi thật qua filterShelfRecordsForUser() (xem routes/reports.js) nên vô hại
      // dù lỡ hiện sai; nhưng quyền HIỆN MỤC NAV (12/2026, vá lỗi hiện tràn cho mọi tài khoản đã đăng
      // nhập) vẫn cần gác riêng qua canViewShelfReportClient() — xem REPORT_KEY_ACCESS_FN ở dưới.
      { key: 'shelfRecords', label: '📋 Kiểm Soát Hàng Hóa' }
    ]
  },
  // Mua Hàng > BAS (v23.30) — module TOP-LEVEL riêng (không nằm dưới dropdown nào, xem BUSINESS_MODULES
  // entry 'muaHang' ở core.js), CÙNG khuôn "checklist" ngay trên: quyền hiện tab MẶC ĐỊNH = rebateViewReport
  // (KHÔNG PHẢI quyền module 0 phẳng, xem REPORT_KEY_ACCESS_FN), dữ liệu là RebateCalculations (số liệu
  // ƯỚC TÍNH chiết khấu đã tính, không có khái niệm phòng ban) nên "xem chéo" đúng nghĩa thấy TOÀN BỘ.
  { key: 'muaHang', label: '🛒 Mua Hàng (BAS)' },
  // Kiểm Kê (📋, 12/2026) — module TOP-LEVEL riêng ở sidebar (PROMOTE khỏi "vanHanh" children ngay
  // trên, theo yêu cầu người dùng "chuyển kiểm kê thành module chính ở slide bar như vận hành, mua
  // hàng") — cùng khuôn flat node "muaHang" ngay trên. Quyền hiện tab RIÊNG (kiemKeReportView, Tab 7
  // "📊 Báo Cáo"), KHÔNG dùng hasModuleAccess() phẳng — xem canViewStocktakeReportClient() (core.js) +
  // REPORT_KEY_ACCESS_FN dưới (KHÔNG đổi khi promote — đã độc lập từ trước). Dữ liệu client nhận được đã
  // lọc đúng dept thật qua filterStocktakeSessionsForUser() (routes/data.js) nên vô hại dù lỡ hiện sai nav.
  { key: 'stocktakeSessions', label: '📋 Kiểm Kê — Kỳ Kiểm Kê' }
];

// PHÁT HIỆN theo yêu cầu người dùng (10/2026): quyền admin-grant riêng "Xem Toàn Bộ Tab Báo Cáo"
// (perms.reportViewAll, xem systemSection.html mục 24) bỏ qua giới hạn theo quyền module bên dưới;
// user.reportExtraKeys mở thêm TỪNG tab cụ thể.
//
// MỞ RỘNG (12/2026, theo yêu cầu TRỰC TIẾP người dùng: "người được cấp quyền xem toàn bộ module báo cáo
// thì có thể xem được tất cả các báo cáo hiện tại ở các module mà không cần phải truy cập vào từng
// module") — TRƯỚC ĐỢT NÀY, đoạn chú thích cũ ở đây nói "CHỈ ảnh hưởng tab nào HIỆN trên nav — dữ liệu
// THẬT vẫn đòi đúng quyền module gốc" là ĐÚNG THỰC TẾ lúc đó (chỉ 2 ngoại lệ checklist/muaHang có dữ
// liệu thật theo kịp) — nay đã mở rộng dữ liệu thật theo kịp cho 24 collection nữa ở routes/reports.js
// (REPORT_CROSS_VIEW_OPEN_COLLECTIONS, xem chú thích đầy đủ tại đó) — nút nav + dữ liệu thật đã NHẤT
// QUÁN với nhau cho toàn bộ các collection đó (không còn "nút hiện nhưng bấm không được").
//
// CỐ Ý LOẠI TRỪ TOÀN BỘ nhóm Nhân Sự khỏi cả 2 bước (nav lẫn dữ liệu thật) — xác nhận rõ ràng với người
// dùng: reportViewAll/reportExtraKeys KHÔNG được bỏ qua quyền module gốc cho các báo cáo Nhân Sự (Phản
// Hồi Nhân Sự, Hồ Sơ Onboarding/Offboarding, Nghỉ Phép, Đổi Ca, Đào Tạo, Tuyển Dụng, Thăng Tiến,
// Onboarding Tân Binh) — REPORT_VIEWALL_EXCLUDED_KEYS dưới đây chặn ĐÚNG những key này tại nav, khớp với
// routes/reports.js (các collection tương ứng KHÔNG có mặt trong REPORT_CROSS_VIEW_OPEN_COLLECTIONS) —
// tránh đúng kiểu lỗi CLAUDE.md cảnh báo "nút hiện nhưng bấm không được" theo chiều ngược lại (nếu để
// nav hiện mà dữ liệu vẫn chặn).
const REPORT_VIEWALL_EXCLUDED_KEYS = new Set([
  'trainingClasses', 'trainingRegistrations', 'trainingTests', 'trainingTestSubmissions',
  'trainingCourses', 'trainingPlans', 'recruitmentJobs', 'recruitmentReferrals',
  'careerPaths', 'careerPathConfirmations', 'onboardingPaths', 'onboardingProgress',
  'hr', 'hrLifecycle', 'leaveRequest', 'shiftSwapRequest'
]);
// Một số key KHÔNG dùng hasModuleAccess() làm mặc định được — "checklist" có tab Báo Cáo RIÊNG bên trong
// chính module đó (module-checklist tách biệt hoàn toàn khỏi Báo Cáo tổng hợp, xem mục 4.7 tài liệu),
// quyền thật là checklistReportView (KHÔNG PHẢI quyền "vào module" phẳng như đa số module khác) — tái
// dùng canViewChecklistReportsClient() để mặc định (chưa có reportViewAll/reportExtraKeys) chỉ hiện cho
// đúng người có quyền xem báo cáo checklist thật, không mở tràn cho mọi người có quyền module 0.
const REPORT_KEY_ACCESS_FN = { checklist: 'canViewChecklistReportsClient', muaHang: 'canViewPurchasingReportClient', shelfRecords: 'canViewShelfReportClient', stocktakeSessions: 'canViewStocktakeReportClient' };
function isReportKeyVisible(key) {
  if (!REPORT_VIEWALL_EXCLUDED_KEYS.has(key)) {
    if (currentUser?.perms?.reportViewAll) return true;
    if (getEffectiveReportExtraKeys(currentUser).includes(key)) return true;
  }
  const fnName = REPORT_KEY_ACCESS_FN[key];
  if (fnName) { const fn = window[fnName]; return typeof fn === 'function' ? !!fn(currentUser) : false; }
  return hasModuleAccess(currentUser, key);
}

// Node cấp 1 hiện được nếu là "Tổng Hợp", hoặc còn quyền vào module đó, hoặc (với node có children)
// còn ÍT NHẤT 1 module con bên trong còn quyền — ẩn hẳn node cha nếu tắt sạch mọi module con của nó.
function isReportNavNodeVisible(node) {
  if (node.key === 'SUMMARY') return true;
  if (node.children) return node.children.some(c => isReportKeyVisible(c.key));
  return isReportKeyVisible(node.key);
}

function findReportNavNode(key) {
  return REPORT_NAV_TREE.find(n => n.key === key);
}

// Trả về key module đang thật sự hiển thị báo cáo — node cấp 1 có children thì LUÔN cần node cấp 2
// (không có báo cáo riêng cho chính node cha, khớp BUSINESS_MODULES "hanhchinh"/"office" vốn không có
// màn hình riêng, chỉ là điểm gộp nav).
function getActiveReportLeafKey() {
  const node = findReportNavNode(reportsNavL1);
  if (node && node.children) return reportsNavL2;
  return reportsNavL1;
}

function renderReportsNavPicker() {
  const l1Bar = document.getElementById('reportsNavL1Bar');
  const l2Wrap = document.getElementById('reportsNavL2Wrap');
  const l2Bar = document.getElementById('reportsNavL2Bar');
  if (!l1Bar || !l2Wrap || !l2Bar) return;

  l1Bar.innerHTML = REPORT_NAV_TREE.filter(isReportNavNodeVisible).map(n => {
    const cls = n.key === reportsNavL1
      ? 'px-3 py-1.5 rounded text-xs font-bold bg-sky-700 text-white'
      : 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
    return `<button type="button" data-op="selectReportsNavL1" data-arg0="${n.key}" class="${cls}">${n.label}</button>`;
  }).join('');

  const activeNode = findReportNavNode(reportsNavL1);
  if (activeNode && activeNode.children) {
    l2Wrap.classList.remove('hidden');
    l2Bar.innerHTML = activeNode.children.filter(c => isReportKeyVisible(c.key)).map(c => {
      const cls = c.key === reportsNavL2
        ? 'px-3 py-1 rounded text-xs font-bold bg-indigo-600 text-white'
        : 'px-3 py-1 rounded text-xs font-bold bg-gray-100 text-gray-700';
      return `<button type="button" data-op="selectReportsNavL2" data-arg0="${c.key}" class="${cls}">${c.label}</button>`;
    }).join('');
  } else {
    l2Wrap.classList.add('hidden');
    l2Bar.innerHTML = '';
  }
}

function selectReportsNavL1(key) {
  window.scrollTo({ top: 0, behavior: 'auto' }); // Tránh "bay xuống cuối" khi đổi lựa chọn — xem setSystemSubTab().
  reportsNavL1 = key;
  const node = findReportNavNode(key);
  // Vào 1 module có children luôn cần chọn sẵn 1 module con để có báo cáo để xem ngay (không bắt
  // người dùng phải tự bấm thêm 1 lần nữa mới thấy nội dung) — ưu tiên module con đầu tiên còn quyền.
  reportsNavL2 = (node && node.children) ? (node.children.find(c => isReportKeyVisible(c.key))?.key || null) : null;
  repopulateReportsDeptFilterOptions(getActiveReportLeafKey());
  renderReports();
}

function selectReportsNavL2(key) {
  window.scrollTo({ top: 0, behavior: 'auto' });
  reportsNavL2 = key;
  repopulateReportsDeptFilterOptions(getActiveReportLeafKey());
  renderReports();
}

// #reportsDeptFilter mặc định liệt kê DB.depts (khối văn phòng, xem populateDropdowns() ~dòng 10345) —
// module Đồng Phục dùng "dept" = TÊN SIÊU THỊ (DB.stores, TÁCH RIÊNG khỏi DB.depts, xem
// lib/createValidation.js uniformPeriods), nên đổi sang danh mục Siêu Thị khi mở tab báo cáo này (và
// đổi LẠI DB.depts khi rời tab, không ảnh hưởng các module khác) — nếu không, dropdown không có lựa
// chọn nào khớp được uniformIssuances.dept nên bộ lọc "theo siêu thị" coi như không dùng được dù
// getRecords()/renderUniformReportExtra() bên dưới đã sẵn sàng lọc đúng theo giá trị chọn.
function repopulateReportsDeptFilterOptions(key) {
  const el = document.getElementById('reportsDeptFilter');
  if (!el) return;
  const prevValue = el.value;
  // "checklist" (v23.29) — phân quyền PHẲNG theo SIÊU THỊ (storeCode), không có khái niệm phòng ban —
  // dùng chung danh mục DB.stores với "uniform" nhưng KHÔNG bật khối multi-select riêng của uniform bên
  // dưới (vẫn dùng select đơn #reportsDeptFilter bình thường).
  const isStoreScoped = key === 'uniform' || key === 'checklist';
  const source = isStoreScoped ? (DB.stores || []) : (DB.depts || []);
  const label = isStoreScoped ? '-- Tất cả siêu thị --' : '-- Tất cả phòng ban --';
  el.placeholder = `${label} (gõ để tìm)`;
  sddSetOptions('reportsDeptFilterDatalist', source);
  el.value = source.includes(prevValue) ? prevValue : ''; // giữ lựa chọn cũ nếu còn hợp lệ ở danh mục mới

  // Đồng Phục: thay bộ lọc 1-siêu-thị bằng chọn NHIỀU siêu thị (yêu cầu người dùng bổ sung — "cộng tổng
  // tồn kho của MỘT NHÓM siêu thị (filter được chọn)") — ẩn hẳn select 1-lựa-chọn, hiện khối checkbox
  // riêng (xem renderUniformReportStoreCheckboxes() ngay dưới). Các module khác GIỮ NGUYÊN #reportsDeptFilter.
  const singleWrap = document.getElementById('reportsDeptFilterSingleWrap');
  const multiWrap = document.getElementById('reportsUniformStoreMultiWrap');
  const isUniform = key === 'uniform';
  if (singleWrap) singleWrap.classList.toggle('hidden', isUniform);
  if (multiWrap) multiWrap.classList.toggle('hidden', !isUniform);
  if (isUniform) renderUniformReportStoreCheckboxes();
}

// Trạng thái chọn siêu thị cho báo cáo Đồng Phục — reset về "chọn hết" (= không giới hạn, giữ đúng hành
// vi mặc định cũ) mỗi lần vào lại tab báo cáo này (xem repopulateReportsDeptFilterOptions() ở trên).
let reportsUniformCheckedStores = new Set();

function renderUniformReportStoreCheckboxes() {
  const wrap = document.getElementById('reportsUniformStoreMultiList');
  if (!wrap) return;
  const stores = DB.stores || [];
  reportsUniformCheckedStores = new Set(stores); // mặc định chọn hết = không giới hạn
  wrap.innerHTML = stores.map(s => `
    <label class="flex items-center gap-1.5 text-xs bg-white border rounded px-2 py-1 cursor-pointer">
      <input type="checkbox" checked data-op-change="toggleUniformReportStoreFromCheckbox" data-arg0="${escapeHtml(s)}" data-arg-el="1" class="uniform-report-store-cb">
      <span>${escapeHtml(s)}</span>
    </label>
  `).join('') || '<span class="text-xs text-gray-400 italic">Chưa có siêu thị nào trong Danh Mục Siêu Thị.</span>';
}

function toggleUniformReportStoreFromCheckbox(storeName, checkboxEl) {
  if (checkboxEl.checked) reportsUniformCheckedStores.add(storeName);
  else reportsUniformCheckedStores.delete(storeName);
  renderReports();
}

function setAllUniformReportStores(checked) {
  // data-arg0 luôn tới đây dạng CHUỖI "true"/"false" (cspCoerceArg() chỉ coerce chuỗi toàn số sang
  // Number, không đụng "true"/"false") — so sánh tường minh, KHÔNG dùng `if (checked)` trực tiếp
  // (chuỗi "false" vẫn truthy, sẽ luôn chạy nhánh "chọn hết" bất kể bấm nút nào — cùng lớp lỗi đã sửa
  // ở setAllPermTreeNodes()).
  const shouldCheck = checked === true || checked === 'true';
  document.querySelectorAll('.uniform-report-store-cb').forEach(cb => { cb.checked = shouldCheck; });
  reportsUniformCheckedStores = shouldCheck ? new Set(DB.stores || []) : new Set();
  renderReports();
}

// null = không giới hạn (đã chọn HẾT, hoặc chưa từng bỏ chọn gì) — khớp hành vi mặc định trước đây (mọi
// siêu thị). Mảng rỗng [] (đã bỏ chọn hết) là lựa chọn hợp lệ — báo cáo sẽ hiện "không có dữ liệu", KHÔNG
// tự âm thầm coi là "không giới hạn" (tránh hiểu nhầm "bỏ chọn hết" = "xem hết").
function getUniformReportSelectedStores() {
  const all = DB.stores || [];
  if (reportsUniformCheckedStores.size >= all.length) return null;
  return Array.from(reportsUniformCheckedStores);
}

// Chặn "render chậm ghi đè render mới": các nút chọn tab Báo Cáo (selectReportsNavL1/L2) gọi renderReports()
// kiểu fire-and-forget (không await), và ngày càng nhiều module dùng getRecords() bất đồng bộ
// (fetchReportRecords() gọi /api/reports/:collection) — nếu người dùng đổi tab NHANH trước khi lần tải
// trước xong, promise cũ trả về sau vẫn sẽ ghi đè #reportsContent bằng đúng nội dung của tab ĐÃ RỜI ĐI
// nếu không có cờ chặn này. Mỗi lần renderReports() chạy sẽ tự tăng số thứ tự riêng; renderModuleReport()
// chỉ ghi DOM nếu vẫn đang là lượt render MỚI NHẤT tại thời điểm dữ liệu tải xong.
let reportsRenderSeq = 0;

// Tab con — cơ chế dùng chung, xem PANE_GROUPS ở core.js. Khối do JS vẽ lại nên gọi renderPaneBar() sau mỗi lần vẽ.
PANE_GROUPS.reports = {
  barId: 'reportsPaneBar', rootId: 'reportsContent',
  tab: () => ['SUMMARY', null].includes(getActiveReportLeafKey() || null) ? 'SUMMARY' : 'MODULE',
  panes: {
    SUMMARY: [['OVERVIEW', '📈 Tổng Quan'], ['APPROVAL', '⏳ Phê Duyệt & Hiệu Suất'], ['DEPT', '🏢 Theo Phòng Ban'], ['FINANCE', '💰 Tài Chính & Hành Chính']],
    MODULE: [['STATS', '📊 Số Liệu'], ['EXTRA', '📌 Phân Tích Riêng'], ['DETAIL', '🔍 Tra Cứu & Xuất']]
  }
};
async function renderReports() {
  const container = document.getElementById('reportsContent');
  if (!container) return;
  renderReportsNavPicker();
  const leafKey = getActiveReportLeafKey();
  const mySeq = ++reportsRenderSeq;
  if (!leafKey || leafKey === 'SUMMARY') { renderReportsSummary(container); return; }
  await renderModuleReport(leafKey, container, mySeq);
}

// Bước 7d/7e — đọc CÓ LỌC ở SQL (routes/reports.js, chỉ 6 collection nhóm A đã hỗ trợ: docs/
// submissions/paymentRequests/operationOrders/operationStoreOpenings/operationRepairs) thay vì luôn
// duyệt nguyên DB.<collection> đã tải hết trong bộ nhớ trình duyệt. Vẫn lọc quyền xem SERVER-SIDE y hệt
// GET /api/data đang dùng (routes/reports.js gọi lại ĐÚNG filter*ForUser() đó) — không đổi ai thấy gì so
// với trước, chỉ đổi CÁCH lấy dữ liệu. Có dự phòng: lỗi mạng/API (hiếm, VD server tạm gián đoạn) tự động
// rơi về cách lọc cũ ngay trong bộ nhớ (DB.<collection> vẫn được tải như trước qua GET /api/data, không
// mất tính năng) — không để 1 lỗi mạng làm cả màn Báo Cáo trắng trơn.
async function fetchReportRecords(collection, dept, from, to, fallbackFilterFn) {
  try {
    const params = new URLSearchParams();
    if (dept) params.set('dept', dept);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const res = await fetch(`/api/reports/${collection}?${params.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    // body.items PHẢI là mảng — không tin phản hồi thiếu/sai hình dạng (VD proxy/middleware lạ trả 200
    // kèm body rỗng {} thay vì lỗi thật) mù quáng, rơi về fallback thay vì để nguyên undefined lan xuống
    // .filter()/.length ở nơi gọi.
    if (!Array.isArray(body.items)) throw new Error('Phản hồi không đúng định dạng (thiếu items[])');
    return body.items;
  } catch (err) {
    console.error(`⚠️ Không gọi được /api/reports/${collection}, dùng lại dữ liệu đã tải sẵn:`, err.message);
    return fallbackFilterFn();
  }
}

// Thống kê dùng chung cho mọi tab module con (trừ "Tổng Hợp") — tổng số hồ sơ trong khoảng lọc, tình
// trạng phê duyệt (nếu module có statusOf) và khối lượng theo phòng ban (trừ khi deptBreakdown:false —
// dùng cho các module không có field dept đáng tin, vd Công Việc/Truyền Thông Nội Bộ).
const REPORT_MODULE_CONFIGS = {
  doc: {
    title: '📂 Báo Cáo Tài Liệu',
    getRecords: (dept, from, to) => fetchReportRecords('docs', dept, from, to,
      () => DB.docs.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to)))
    , statusOf: r => r.status
  },
  submission: {
    title: '📜 Báo Cáo Văn Bản Trình',
    getRecords: (dept, from, to) => fetchReportRecords('submissions', dept, from, to,
      () => DB.submissions.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status
  },
  car: {
    title: '🚗 Báo Cáo Đăng Ký Xe',
    getRecords: (dept, from, to) => fetchReportRecords('carRegs', dept, from, to,
      () => DB.carRegs.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    // Đủ 8 trạng thái thật của Đăng Ký Xe (khớp statusLabel ở module-dangkyxe.js:551) — trước đây
    // thiếu statusBuckets nên rơi vào mặc định 3 trạng thái PENDING/APPROVED/REJECTED, âm thầm bỏ
    // sót IN_PROGRESS/DRAFT/AWAITING_EVALUATION/COMPLETED/CANCELLED khỏi biểu đồ trạng thái.
    statusBuckets: [
      ['PENDING', 'Đang chờ duyệt', 'bg-yellow-500'],
      ['APPROVED', 'Đã phê duyệt', 'bg-green-500'],
      ['IN_PROGRESS', 'LX Đã Xác Nhận Chuyến', 'bg-indigo-500'],
      ['AWAITING_EVALUATION', 'Chờ đánh giá', 'bg-amber-500'],
      ['COMPLETED', 'Hoàn thành', 'bg-emerald-600'],
      ['DRAFT', 'Cần bổ sung — chờ sửa lại', 'bg-gray-400'],
      ['REJECTED', 'Từ chối', 'bg-red-500'],
      ['CANCELLED', 'Đã hủy chuyến', 'bg-slate-500']
    ]
  },
  office: {
    title: '🛒 Báo Cáo Văn Phòng Tổng Hợp',
    getRecords: (dept, from, to) => fetchReportRecords('officeReqs', dept, from, to,
      () => DB.officeReqs.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    renderExtra: renderOfficeReportExtra,
    extraRows: records => {
      const bySubType = { MUA_BAN: 0, SUA_CHUA: 0 };
      records.filter(o => o.status === 'APPROVED').forEach(o => { bySubType[o.subType] = (bySubType[o.subType] || 0) + (o.amount || 0); });
      return [['Dự toán Mua sắm (VNĐ)', bySubType.MUA_BAN], ['Dự toán Sửa chữa (VNĐ)', bySubType.SUA_CHUA]];
    }
  },
  contract: {
    title: '📄 Báo Cáo Hợp Đồng',
    getRecords: (dept, from, to) => fetchReportRecords('contracts', dept, from, to,
      () => DB.contracts.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.approvalStatus,
    renderExtra: renderContractReportExtra,
    extraRows: records => {
      const approved = records.filter(c => c.approvalStatus === 'APPROVED');
      const rawNow = new Date();
      const now = new Date(rawNow.getFullYear(), rawNow.getMonth(), rawNow.getDate());
      const activeValue = approved.filter(c => new Date(c.endDate) >= now).reduce((s, c) => s + (c.amount || 0), 0);
      const expiredValue = approved.filter(c => new Date(c.endDate) < now).reduce((s, c) => s + (c.amount || 0), 0);
      return [['Giá trị Hợp đồng còn hiệu lực (VNĐ)', activeValue], ['Giá trị Hợp đồng đã hết hạn (VNĐ)', expiredValue]];
    }
  },
  minutes: {
    title: '📝 Báo Cáo Biên Bản Họp',
    getRecords: (dept, from, to) => fetchReportRecords('meetingMinutes', dept, from, to,
      () => DB.meetingMinutes.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to)))
  },
  meeting: {
    title: '🏢 Báo Cáo Phòng Họp',
    getRecords: (dept, from, to) => fetchReportRecords('meetings', dept, from, to,
      () => DB.meetings.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    statusBuckets: [['PENDING', 'Đang chờ', 'bg-yellow-500'], ['APPROVED', 'Đã duyệt', 'bg-green-500'], ['CANCELLED', 'Đã huỷ', 'bg-red-500']]
  },
  vpp: {
    title: '🖇️ Báo Cáo Văn Phòng Phẩm',
    getRecords: (dept, from, to) => fetchReportRecords('vppRegistrations', dept, from, to,
      () => DB.vppRegistrations.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    statusBuckets: [['NHAP', 'Nháp', 'bg-gray-400'], ['PENDING', 'Đang chờ', 'bg-yellow-500'], ['APPROVED', 'Đã duyệt', 'bg-green-500'], ['REJECTED', 'Từ chối', 'bg-red-500']]
  },
  internal: {
    title: '📣 Báo Cáo Truyền Thông Nội Bộ',
    // Kênh toàn công ty, không lọc theo phòng ban (khớp hành vi Góc chia sẻ hiện tại — ai cũng xem được).
    // Loại bài PENDING/REJECTED (chỉ xảy ra ở Góc chia sẻ, xem canViewInternalPost() ở lib/recordViewScope.js)
    // — chưa từng công khai thật sự, tính vào báo cáo sẽ thổi phồng số liệu hoạt động.
    getRecords: (dept, from, to) => fetchReportRecords('internalPosts', dept, from, to,
      () => DB.internalPosts.filter(r => r.status !== 'PENDING' && r.status !== 'REJECTED' && isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false,
    renderExtra: renderInternalReportExtra
  },
  // Gap-fill Đào Tạo/Tuyển Dụng/Thăng Tiến (đợt rà soát chuyên sâu mới, mức Trung bình) — xem chú thích
  // đầy đủ ở REPORT_NAV_TREE. Cả 12 entry đều KHÔNG có "dept" thật (trainingClasses/trainingRegistrations/
  // trainingTests/trainingTestSubmissions/trainingCourses/trainingPlans/careerPaths/recruitmentJobs/
  // onboardingPaths/onboardingProgress công khai toàn công ty hoặc gác quyền phẳng theo username, không
  // theo phòng ban) NGOẠI TRỪ careerPathConfirmations/recruitmentReferrals (có field "dept" thật, dùng
  // lọc bình thường) — nên đa số dùng deptBreakdown:false, khớp đúng field dept THẬT của server
  // (REPORT_QUERY_CONFIGS, routes/reports.js).
  trainingClasses: {
    title: '📚 Báo Cáo Lớp Học',
    getRecords: (dept, from, to) => fetchReportRecords('trainingClasses', dept, from, to,
      () => DB.trainingClasses.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false,
    statusOf: r => r.status,
    statusBuckets: [['OPEN', 'Đang mở', 'bg-green-500'], ['CLOSED', 'Đã đóng', 'bg-gray-500']]
  },
  trainingRegistrations: {
    title: '📝 Báo Cáo Đăng Ký Lớp',
    getRecords: (dept, from, to) => fetchReportRecords('trainingRegistrations', dept, from, to,
      () => DB.trainingRegistrations.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false,
    statusOf: r => r.result,
    statusBuckets: [['REGISTERED', 'Đã đăng ký', 'bg-blue-500'], ['PASSED', 'Đạt', 'bg-green-500'], ['FAILED', 'Không đạt', 'bg-red-500'], ['CANCELLED', 'Đã huỷ', 'bg-gray-500']]
  },
  trainingTests: {
    title: '❓ Báo Cáo Ngân Hàng Câu Hỏi',
    getRecords: (dept, from, to) => fetchReportRecords('trainingTests', dept, from, to,
      () => DB.trainingTests.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false
  },
  trainingTestSubmissions: {
    title: '✅ Báo Cáo Bài Làm / Kết Quả',
    getRecords: (dept, from, to) => fetchReportRecords('trainingTestSubmissions', dept, from, to,
      () => DB.trainingTestSubmissions.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false,
    statusOf: r => r.gradingStatus,
    statusBuckets: [['COMPLETE', 'Đã chấm xong', 'bg-green-500'], ['PENDING_ESSAY_GRADING', 'Chờ chấm Nghị Luận', 'bg-yellow-500']]
  },
  trainingCourses: {
    title: '📘 Báo Cáo Chương Trình Đào Tạo',
    getRecords: (dept, from, to) => fetchReportRecords('trainingCourses', dept, from, to,
      () => DB.trainingCourses.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false
  },
  trainingPlans: {
    title: '🗓️ Báo Cáo Kế Hoạch Đào Tạo',
    getRecords: (dept, from, to) => fetchReportRecords('trainingPlans', dept, from, to,
      () => DB.trainingPlans.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false
  },
  recruitmentJobs: {
    title: '📋 Báo Cáo Tin Tuyển Dụng',
    getRecords: (dept, from, to) => fetchReportRecords('recruitmentJobs', dept, from, to,
      () => DB.recruitmentJobs.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false,
    statusOf: r => r.status,
    statusBuckets: [['OPEN', 'Đang tuyển', 'bg-green-500'], ['FILLED', 'Đã tuyển đủ', 'bg-blue-500'], ['CLOSED', 'Đã đóng', 'bg-gray-500']]
  },
  recruitmentReferrals: {
    title: '🤝 Báo Cáo Giới Thiệu Ứng Viên',
    getRecords: (dept, from, to) => fetchReportRecords('recruitmentReferrals', dept, from, to,
      () => DB.recruitmentReferrals.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    statusBuckets: [['NEW', 'Chưa xử lý', 'bg-gray-500'], ['NO_ANSWER', 'Không nghe máy', 'bg-amber-500'], ['CONTACTED', 'Đã liên hệ', 'bg-yellow-500'], ['INTERVIEW', 'Đã hẹn PV', 'bg-blue-500'], ['HIRED', 'Đã đến nhận việc', 'bg-green-500'], ['REJECTED', 'Không phù hợp', 'bg-red-500'], ['NO_SHOW', 'Không đến PV', 'bg-orange-500'], ['NO_START', 'Không đến nhận việc', 'bg-rose-500']]
  },
  careerPaths: {
    title: '🪜 Báo Cáo Lộ Trình Thăng Tiến (Danh Mục)',
    getRecords: (dept, from, to) => fetchReportRecords('careerPaths', dept, from, to,
      () => DB.careerPaths.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false
  },
  careerPathConfirmations: {
    title: '✔️ Báo Cáo Xác Nhận Hoàn Thành Lộ Trình',
    getRecords: (dept, from, to) => fetchReportRecords('careerPathConfirmations', dept, from, to,
      () => DB.careerPathConfirmations.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to)))
  },
  onboardingPaths: {
    title: '🆕 Báo Cáo Lộ Trình Tân Binh (Danh Mục)',
    getRecords: (dept, from, to) => fetchReportRecords('onboardingPaths', dept, from, to,
      () => DB.onboardingPaths.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false
  },
  onboardingProgress: {
    title: '📈 Báo Cáo Tiến Độ Tân Binh',
    getRecords: (dept, from, to) => fetchReportRecords('onboardingProgress', dept, from, to,
      () => DB.onboardingProgress.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false
  },
  uniform: {
    title: '👕 Báo Cáo Đồng Phục',
    // uniformIssuances (cấp cho nhân viên) là bản ghi phẳng duy nhất khớp khuôn getRecords()/dept/
    // createdAt chung — kỳ cấp phát (uniformPeriods) chứa allocations[] lồng nhau nên không đưa vào
    // records chính, thay vào đó renderUniformReportExtra() bên dưới tự tính thêm số liệu phân bổ/tồn
    // kho (dùng chung logic computeUniformStockClient() ở phần module Đồng Phục phía trên).
    // Bỏ qua tham số `dept` (single-select #reportsDeptFilter, đã ẩn cho module này) — module Đồng Phục
    // dùng riêng bộ lọc chọn NHIỀU siêu thị (getUniformReportSelectedStores(), null = không giới hạn).
    // fetchReportRecords() chỉ thu hẹp theo NGÀY ở SQL (không truyền dept — API chỉ hỗ trợ 1 giá trị,
    // không khớp bộ lọc CHỌN NHIỀU siêu thị này) — lọc theo danh sách siêu thị đã chọn vẫn làm ở JS như
    // cũ, SAU khi đã nhận về (đúng y hệt kết quả cuối, chỉ đổi nguồn tải ban đầu).
    getRecords: (dept, from, to) => {
      const selected = getUniformReportSelectedStores();
      return fetchReportRecords('uniformIssuances', '', from, to,
        () => DB.uniformIssuances.filter(r => isInDateRange(r.createdAt, from, to))
      ).then(items => items.filter(r => !selected || selected.includes(r.dept)));
    },
    renderExtra: renderUniformReportExtra,
    extraRows: records => {
      const totalIssuedQty = records.reduce((sum, r) => sum + (r.items || []).reduce((s, it) => s + (it.qty || 0), 0), 0);
      return [['Tổng SL đã cấp cho nhân viên (trong khoảng lọc)', totalIssuedQty]];
    }
  },
  task: {
    title: '✅ Báo Cáo Công Việc',
    // Công việc không có field phòng ban đáng tin (giao theo người, không theo phòng ban) — không lọc/không xếp theo phòng ban, khớp renderReportsSummary() hiện tại.
    getRecords: (dept, from, to) => fetchReportRecords('tasks', dept, from, to,
      () => DB.tasks.filter(t => isInDateRange(t.createdAt, from, to))),
    deptBreakdown: false,
    statusOf: t => t.status,
    statusBuckets: [['TODO', 'Chưa bắt đầu', 'bg-gray-500'], ['DOING', 'Đang thực hiện', 'bg-blue-500'], ['DONE', 'Hoàn thành', 'bg-green-500'], ['CANCELLED', 'Đã huỷ', 'bg-red-500']],
    renderExtra: renderTaskReportExtra
  },
  // 5 module dưới đây (license/payment/budget/itSupport/periodicReport) TRƯỚC ĐỢT NÀY chưa hề có báo
  // cáo nào cả — bổ sung theo đúng khuôn getRecords(dept,from,to) chung, mỗi cái ở đúng 1 cấp (module
  // con thật, không tách sâu thêm xuống từng tab con bên trong — vd Đồng Phục Kỳ Cấp Phát/Điều Chuyển
  // Kho vẫn gộp qua "uniform" như cũ) để tránh đoán sai tên field khi chưa kiểm chứng kỹ từng tab con.
  license: {
    title: '🪪 Báo Cáo Giấy Phép',
    // rootLicenseId == null: chỉ tính hồ sơ GỐC, không tính từng bản gia hạn/sửa đổi con (khớp cách
    // renderLicenseDashboard() đếm "Tổng" — xem getLicenseFamilyLatest()).
    getRecords: (dept, from, to) => fetchReportRecords('licenses', dept, from, to,
      () => DB.licenses.filter(r => r.rootLicenseId == null && (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status
  },
  payment: {
    title: '💰 Báo Cáo Thanh Toán',
    getRecords: (dept, from, to) => fetchReportRecords('paymentRequests', dept, from, to,
      () => DB.paymentRequests.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    statusBuckets: [['PENDING', 'Đang chờ duyệt', 'bg-yellow-500'], ['NEED_INFO', 'Chờ bổ sung', 'bg-orange-500'], ['APPROVED', 'Đã duyệt', 'bg-cyan-500'], ['PAID', 'Đã thanh toán', 'bg-green-500'], ['REJECTED', 'Từ chối', 'bg-red-500']]
  },
  // v23.0 — module Ngân Sách thiết kế lại (xem module-ngansach.js), báo cáo đổi sang đọc budgetLines
  // (dòng Đề Xuất/Phê Duyệt/Sử Dụng) thay vì budgetPeriods (Kỳ ngân sách đã bỏ, không còn dữ liệu mới).
  budget: {
    title: '📊 Báo Cáo Ngân Sách',
    getRecords: (dept, from, to) => fetchReportRecords('budgetLines', dept, from, to,
      () => DB.budgetLines.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    statusBuckets: [['SUBMITTED', 'Chờ duyệt', 'bg-yellow-500'], ['APPROVED', 'Đã duyệt', 'bg-green-500'], ['REJECTED', 'Từ chối', 'bg-red-500']]
  },
  itSupport: {
    title: '🖥️ Báo Cáo Hỗ Trợ IT',
    getRecords: (dept, from, to) => fetchReportRecords('itSupportTickets', dept, from, to,
      () => DB.itSupportTickets.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    statusBuckets: [['TODO', 'Chưa xử lý', 'bg-gray-500'], ['DOING', 'Đang xử lý', 'bg-blue-500'], ['DONE', 'Hoàn thành', 'bg-green-500'], ['CANCELLED', 'Đã huỷ', 'bg-red-500']]
  },
  periodicReport: {
    title: '📅 Báo Cáo Định Kỳ (Kỳ Báo Cáo)',
    getRecords: (dept, from, to) => fetchReportRecords('reportPeriods', dept, from, to,
      () => DB.reportPeriods.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to)))
  },
  // Gap-fill (đợt rà soát chuyên sâu 9/2026, mức Trung bình) — xem chú thích đầy đủ ở entry
  // 'itSupportGroup' trong REPORT_NAV_TREE.
  itPriceApproval: {
    title: '💲 Báo Cáo Phê Duyệt Giá',
    getRecords: (dept, from, to) => fetchReportRecords('itPriceApprovals', dept, from, to,
      () => DB.itPriceApprovals.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    statusBuckets: [['PENDING', 'Chờ duyệt', 'bg-yellow-500'], ['APPROVED', 'Đã duyệt', 'bg-green-500'], ['REJECTED', 'Từ chối', 'bg-red-500']]
  },
  itServiceRenewal: {
    title: '🔄 Báo Cáo Gia Hạn Dịch Vụ CNTT',
    getRecords: (dept, from, to) => fetchReportRecords('itServiceRenewals', dept, from, to,
      () => DB.itServiceRenewals.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to)))
  },
  // Gap-fill (rà soát "module còn thiếu trong Báo Cáo", Nhóm B — CHỈ 3 phần dữ liệu không thuộc nhóm
  // cực nhạy cảm, xem chú thích ở REPORT_NAV_TREE). Cả 4 config dưới đây dùng field "dept" chuẩn
  // (forceOwnDept:true ở lib/createValidation.js validateAndPrepareCreate() luôn gán record.dept =
  // user.dept lúc tạo, xem dòng ~3122 file đó — hoàn toàn khớp khuôn 16 module đã có ở trên, không cần
  // field riêng nào khác). "createdAt || id" (id = Date.now() lúc tạo, gán CHO MỌI collection ở CÙNG
  // điểm ghi đó) làm mốc thời gian dự phòng cho hrProcesses/operationOrders/operationStoreOpenings/
  // operationRepairs — các collection này KHÔNG tự gán createdAt tường minh trong extraValidate như
  // hrFeedback (dòng ~1596 lib/createValidation.js), isInDateRange() (core.js) chấp nhận number vì rơi
  // vào nhánh fallback `new Date(dateStr)` khi parseVNDateTime() (chỉ nhận chuỗi) trả null.
  hr: {
    title: '🤝 Báo Cáo HCRC Đồng Hành',
    // Dữ liệu ĐÃ được lọc đúng phạm vi trước khi tới client (filterHrFeedbackForUser(), lib/recordViewScope.js
    // — chỉ chính người hỏi + nhanSuManage/admin thấy được) nên bảng "Tra cứu chi tiết" bên dưới KHÔNG lộ
    // câu hỏi/câu trả lời của người khác cho người không có quyền — an toàn dùng chung 1 khuôn getRecords
    // như mọi module khác, không cần ẩn bớt field nào thêm ở đây.
    getRecords: (dept, from, to) => fetchReportRecords('hrFeedback', dept, from, to,
      () => DB.hrFeedback.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.status,
    statusBuckets: [['PENDING', 'Chưa trả lời', 'bg-yellow-500'], ['ANSWERED', 'Đã trả lời', 'bg-green-500']]
  },
  hrLifecycle: {
    title: '🆕 Báo Cáo Onboarding / Offboarding',
    getRecords: (dept, from, to) => fetchReportRecords('hrProcesses', dept, from, to,
      () => DB.hrProcesses.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt || r.id, from, to))),
    statusOf: r => r.status,
    statusBuckets: [['IN_PROGRESS', 'Đang thực hiện', 'bg-yellow-500'], ['COMPLETED', 'Hoàn tất', 'bg-green-500'], ['CANCELLED', 'Đã huỷ', 'bg-red-500']]
  },
  // leaveRequests/shiftSwapRequests KHÔNG có field "dept" thật (khoá theo employeeCode, xem
  // defaultLeaveRequest()/defaultShiftSwapRequest() ở lib/attendance.js) -> deptBreakdown:false, cùng
  // khuôn trainingClasses/trainingRegistrations ở trên.
  leaveRequest: {
    title: '🏖️ Báo Cáo Nghỉ Phép',
    getRecords: (dept, from, to) => fetchReportRecords('leaveRequests', dept, from, to,
      () => DB.leaveRequests.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false,
    statusOf: r => r.status,
    statusBuckets: [['PENDING', 'Đang chờ', 'bg-yellow-500'], ['APPROVED', 'Đã duyệt', 'bg-green-500'], ['REJECTED', 'Từ chối', 'bg-red-500'], ['CANCELLED', 'Đã huỷ', 'bg-gray-500']]
  },
  shiftSwapRequest: {
    title: '🔄 Báo Cáo Đổi Ca',
    getRecords: (dept, from, to) => fetchReportRecords('shiftSwapRequests', dept, from, to,
      () => DB.shiftSwapRequests.filter(r => isInDateRange(r.createdAt, from, to))),
    deptBreakdown: false,
    statusOf: r => r.status,
    // applyApproveShiftSwap()/applyRejectShiftSwap() (lib/attendance.js) chỉ sinh đúng 3 trạng thái này
    // cho BẢN GHI shiftSwapRequests — "SWAPPED" là trạng thái của dòng shiftRoster bị đổi, KHÔNG phải của
    // chính đơn đổi ca, không liệt kê nhầm vào đây.
    statusBuckets: [['PENDING', 'Đang chờ', 'bg-yellow-500'], ['APPROVED', 'Đã duyệt', 'bg-green-500'], ['REJECTED', 'Từ chối', 'bg-red-500']]
  },
  // "vanHanh" (key trùng node cha, cùng khuôn "office" ở trên) = Đơn Hàng, luồng DUY NHẤT trong 3 luồng
  // Vận Hành còn giữ quy trình duyệt/trạng thái thật (status) — 2 luồng Mở Mới/Sửa Chữa (bên dưới) bản
  // thân hồ sơ đi thẳng "đã duyệt" ngay lúc tạo (Mục H, xem lib/workflowEngine.js), chỉ giai đoạn Dự
  // toán (estimateStatus) mới có quy trình duyệt thật nên dùng field đó làm statusOf thay vì status.
  vanHanh: {
    title: '📦 Báo Cáo Đơn Hàng (Vận Hành)',
    getRecords: (dept, from, to) => fetchReportRecords('operationOrders', dept, from, to,
      () => DB.operationOrders.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt || r.id, from, to))),
    // RÚT GỌN (11/2026, luồng Nhập/Hủy Hàng đã tắt hẳn — người dùng xác nhận lại "không còn trạng thái
    // nữa"): KHÔNG còn 3 bucket riêng AWAITING_RECEIPT/RECEIVED/RECEIPT_CANCELLED — gộp chung vào
    // 'APPROVED' (đã qua xong bước duyệt, bất kể giai đoạn nhập hàng cũ của hồ sơ LỊCH SỬ ra sao, cùng
    // ý nghĩa OP_ORDER_APPROVED_FAMILY ở module-vanhanh.js). KHÔNG gọi thẳng hằng số đó ở đây vì cụm
    // module nạp lười "baocaoquantri" không khai deps tới "vanhanh" — trùng lặp nhỏ cục bộ thay vào đó.
    statusOf: r => (r.status === 'AWAITING_RECEIPT' || r.status === 'RECEIVED' || r.status === 'RECEIPT_CANCELLED') ? 'APPROVED' : r.status,
    statusBuckets: [['PENDING', 'Đang chờ duyệt', 'bg-yellow-500'], ['APPROVED', 'Đã phê duyệt', 'bg-green-500'], ['REJECTED', 'Từ chối', 'bg-red-500']]
  },
  // estimateStatus buckets: Vận Hành > Siêu Thị ĐÃ BỎ HẲN phê duyệt Dự toán (chủ ứng dụng xác nhận) —
  // bấm Lưu là APPROVED ngay, không còn ai duyệt nên bỏ hẳn bucket PENDING (không còn hồ sơ MỚI nào dừng
  // ở đây nữa — hồ sơ CŨ kẹt PENDING cũng được migrateStuckOperationApprovalStatuses() (seedDefaults.js)
  // tự chuyển sang APPROVED mỗi lúc khởi động server) + đổi nhãn APPROVED bỏ chữ "duyệt". REJECTED giữ
  // lại CHỈ để hiển thị nốt dữ liệu CŨ (trước Mục H) còn tồn, không còn hồ sơ MỚI nào rơi vào đây.
  operationStoreOpen: {
    title: '🏬 Báo Cáo Mở Mới Siêu Thị',
    getRecords: (dept, from, to) => fetchReportRecords('operationStoreOpenings', dept, from, to,
      () => DB.operationStoreOpenings.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt || r.id, from, to))),
    statusOf: r => r.estimateStatus,
    statusBuckets: [['DRAFT', 'Chưa lập dự toán', 'bg-gray-400'], ['APPROVED', 'Đã lập dự toán', 'bg-green-500'], ['REJECTED', 'Dự toán bị từ chối (dữ liệu cũ)', 'bg-red-500']]
  },
  operationRepair: {
    title: '🔧 Báo Cáo Sửa Chữa Siêu Thị',
    getRecords: (dept, from, to) => fetchReportRecords('operationRepairs', dept, from, to,
      () => DB.operationRepairs.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt || r.id, from, to))),
    statusOf: r => r.estimateStatus,
    statusBuckets: [['DRAFT', 'Chưa lập dự toán', 'bg-gray-400'], ['APPROVED', 'Đã lập dự toán', 'bg-green-500'], ['REJECTED', 'Dự toán bị từ chối (dữ liệu cũ)', 'bg-red-500']]
  },
  // Checklist Đánh Giá Siêu Thị (v23.29, "xem chéo" theo yêu cầu người dùng) — quyền hiện tab dùng
  // canViewChecklistReportsClient() thay vì hasModuleAccess() phẳng (xem REPORT_KEY_ACCESS_FN ở
  // isReportKeyVisible() trên) + filterFn RIÊNG ở server (filterChecklistSubmissionsForReportCrossView,
  // lib/recordViewScope.js) cho phép reportViewAll/reportExtraKeys thấy TOÀN BỘ bài nộp dù không tham
  // gia — bản ghi KHÔNG có "createdAt"/"dept" (phân quyền phẳng theo storeCode, xem sql/schema.sql), dùng
  // submittedAt/startedAt cho ngày và storeCode cho bộ lọc "phòng ban" (thật ra là siêu thị, xem
  // repopulateReportsDeptFilterOptions() ở trên). Đây là bản TÓM TẮT chung (tổng số/trạng thái/đạt-chưa
  // đạt) — báo cáo VSATTP chi tiết (cây hạng mục/điểm trừ) vẫn CHỈ có ở tab Báo Cáo nội bộ của module
  // Checklist (checklistReportView thật, xem mục 4.7 tài liệu), không lặp lại ở đây.
  checklist: {
    title: '✅ Báo Cáo Checklist Đánh Giá Siêu Thị',
    getRecords: (dept, from, to) => fetchReportRecords('checklistSubmissions', '', from, to,
      () => DB.checklistSubmissions.filter(r => isInDateRange(r.submittedAt || r.startedAt, from, to))
    ).then(items => items.filter(r => !dept || r.storeCode === dept)),
    statusOf: r => r.status,
    statusBuckets: [['DRAFT', 'Đang làm', 'bg-gray-400'], ['SUBMITTED', 'Đã nộp', 'bg-green-500']],
    // Bản ghi dùng field "storeCode" (siêu thị), không phải "dept" (phòng ban) như đa số module khác —
    // tắt khối "Khối Lượng Theo Phòng Ban" mặc định (đọc thẳng r.dept, sẽ luôn rỗng) thay vì hiện 1 khối
    // trống vô nghĩa; bộ lọc siêu thị + cột storeCode ở bảng chi tiết bên dưới vẫn đủ dùng để xem theo
    // từng siêu thị.
    deptBreakdown: false,
    extraRows: records => {
      const submitted = records.filter(r => r.status === 'SUBMITTED');
      const passed = submitted.filter(r => r.isPassed === true).length;
      const failed = submitted.filter(r => r.isPassed === false).length;
      return [['Đã nộp — Đạt', passed], ['Đã nộp — Chưa đạt', failed]];
    }
  },
  // "Kiểm Soát Hàng Hóa" (Phase 1 MVP, 11/2026) — dùng field "dept" chuẩn (= tên siêu thị, forceOwnDept
  // ở server) như vanHanh/operationStoreOpen ngay trên, không phải "storeCode" như checklist. Không có
  // statusOf/statusBuckets (ghi nhận không có vòng đời trạng thái phê duyệt ở Phase 1 MVP này).
  shelfRecords: {
    title: '📋 Báo Cáo Kiểm Soát Hàng Hóa',
    getRecords: (dept, from, to) => fetchReportRecords('shelfRecords', dept, from, to,
      () => DB.shelfRecords.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to)))
  },
  // Kiểm Kê (Phase 1 MVP, 11/2026) — CHỈ Tab 1 "Kỳ Kiểm Kê" đã code (stocktakeSessions), dùng field
  // "dept" chuẩn (= tên siêu thị) giống shelfRecords ngay trên. statusOf/statusBuckets theo đúng 3 trạng
  // thái thật của vòng đời Kỳ (xem TRANG_THAI/TRANG_THAI_LABEL ở lib/stocktakeEngine.js) — KHÔNG phải
  // vòng đời phê duyệt như đa số module khác.
  stocktakeSessions: {
    title: '📋 Báo Cáo Kiểm Kê — Kỳ Kiểm Kê',
    getRecords: (dept, from, to) => fetchReportRecords('stocktakeSessions', dept, from, to,
      () => DB.stocktakeSessions.filter(r => (!dept || r.dept === dept) && isInDateRange(r.createdAt, from, to))),
    statusOf: r => r.trangThai,
    statusBuckets: [['NHAP', 'Nháp', 'bg-gray-400'], ['DANG_HOAT_DONG', 'Đang hoạt động', 'bg-green-500'], ['DA_CHOT', 'Đã chốt', 'bg-sky-600']]
  },
  // Mua Hàng > BAS (v23.30) — CÙNG khuôn "checklist" ngay trên: "xem chéo" thấy TOÀN BỘ (dept='' luôn),
  // RebateCalculations không có field Dept/status (mỗi bản ghi là 1 lần TÍNH XONG, không có vòng đời
  // trạng thái riêng như checklist) — bỏ statusOf/statusBuckets, dùng extraRows() hiện tổng doanh số căn
  // cứ + tổng ước tính chiết khấu (bản TÓM TẮT chung — chi tiết đầy đủ theo NCC/điều khoản vẫn ở tab Báo
  // Cáo nội bộ của module Mua Hàng, rebateViewReport thật, không lặp lại ở đây).
  muaHang: {
    title: '🛒 Báo Cáo Chiết Khấu/Thưởng NCC (Mua Hàng)',
    getRecords: (dept, from, to) => fetchReportRecords('rebateCalculations', '', from, to,
      () => (DB.rebateCalculations || []).filter(r => isInDateRange(r.periodStart, from, to))),
    deptBreakdown: false,
    extraRows: records => {
      const totalBasis = records.reduce((s, r) => s + Number(r.basisAmount || 0), 0);
      const totalRebate = records.reduce((s, r) => s + Number(r.rebateAmount || 0), 0);
      return [
        ['Tổng Doanh Số Căn Cứ (trong khoảng lọc)', totalBasis.toLocaleString('vi-VN') + 'đ'],
        ['Tổng Ước Tính Chiết Khấu (trong khoảng lọc)', totalRebate.toLocaleString('vi-VN') + 'đ']
      ];
    }
  }
};

async function renderModuleReport(moduleKey, container, renderSeq) {
  const config = REPORT_MODULE_CONFIGS[moduleKey];
  if (!config) { container.innerHTML = ''; renderPaneBar('reports'); return; }
  const fromDate = document.getElementById('reportsFromDate')?.value || '';
  const toDate = document.getElementById('reportsToDate')?.value || '';
  const deptFilter = document.getElementById('reportsDeptFilter')?.value || '';
  // await luôn an toàn dù getRecords() của module đó là sync (đa số, trả mảng thẳng — Promise.resolve()
  // ngầm định) hay async (các collection Bước 7e/7h gọi fetchReportRecords()).
  const records = await config.getRecords(deptFilter, fromDate, toDate);
  // Trong lúc chờ ở trên, người dùng có thể đã đổi sang tab khác (renderReports() chạy lượt mới hơn) —
  // bỏ qua, KHÔNG ghi đè DOM của tab hiện tại bằng dữ liệu của tab đã rời đi (xem chú thích reportsRenderSeq).
  if (renderSeq !== undefined && renderSeq !== reportsRenderSeq) return;

  const totalHTML = `
    <div class="bg-white p-4 rounded border">
      <div class="text-2xl font-bold text-sky-700">${records.length.toLocaleString('vi-VN')}</div>
      <div class="text-xs text-gray-600 mt-1">Tổng số hồ sơ trong khoảng đã chọn</div>
    </div>
  `;

  let statusHTML = '';
  if (config.statusOf) {
    const buckets = config.statusBuckets || [['PENDING', 'Đang chờ duyệt', 'bg-yellow-500'], ['APPROVED', 'Đã phê duyệt', 'bg-green-500'], ['REJECTED', 'Bị từ chối', 'bg-red-500']];
    const counts = {};
    buckets.forEach(([key]) => { counts[key] = 0; });
    records.forEach(r => { const s = config.statusOf(r); if (s in counts) counts[s]++; });
    statusHTML = `
      <div class="bg-white p-4 rounded border">
        <h4 class="font-bold text-gray-800 mb-3">⏳ Tình Trạng</h4>
        <div class="space-y-2">${buckets.map(([key, label, color]) => buildStatBarHTML(label, counts[key], records.length, color)).join('')}</div>
      </div>
    `;
  }

  let deptHTML = '';
  if (config.deptBreakdown !== false) {
    const deptTotals = {};
    records.forEach(r => { if (r.dept) deptTotals[r.dept] = (deptTotals[r.dept] || 0) + 1; });
    const deptEntries = Object.entries(deptTotals).sort((a, b) => b[1] - a[1]);
    if (deptEntries.length) {
      const maxDept = Math.max(1, ...deptEntries.map(e => e[1]));
      deptHTML = `
        <div class="bg-white p-4 rounded border">
          <h4 class="font-bold text-gray-800 mb-3">🏢 Khối Lượng Theo Phòng Ban</h4>
          <div class="space-y-2">${deptEntries.map(([d, c]) => buildStatBarHTML(d, c, maxDept, 'bg-sky-500')).join('')}</div>
        </div>
      `;
    }
  }

  const extraHTML = config.renderExtra
    ? config.renderExtra(records)
    : (config.extraRows ? renderGenericExtraRowsHTML(config.extraRows(records)) : '');
  // detailHTML PHẢI render trước previewLauncherHTML — renderReportDetailSection() là nơi gán
  // reportDetailContext/reportDetailSelectedCols[moduleKey] mà buildReportPreviewLauncherHTML() (qua
  // nút "Xem Trước") sẽ đọc lại khi bấm; thứ tự HIỂN THỊ trên trang (Mục 1 trước Mục 2, xem dưới) không
  // liên quan gì tới thứ tự GỌI HÀM ở đây.
  const detailHTML = renderReportDetailSection(moduleKey, records, config);
  const previewLauncherHTML = buildReportPreviewLauncherHTML(moduleKey);

  container.innerHTML = `
    <div data-pane="STATS" class="grid grid-cols-1 md:grid-cols-3 gap-4">
      ${totalHTML}
      ${statusHTML}
      ${deptHTML}
    </div>
    ${extraHTML ? `<div data-pane="${config.renderExtra ? 'EXTRA' : 'STATS'}" class="space-y-6">${extraHTML}</div>` : ''}
    <div data-pane="DETAIL" class="space-y-6">
      ${previewLauncherHTML}
      ${detailHTML}
    </div>
  `;
  renderPaneBar('reports');
}

// ==========================================
// TRA CỨU CHI TIẾT — lọc đa chiều theo TỪNG TRƯỜNG/trạng thái thực tế có trong dữ liệu module (không
// hardcode danh sách trường cho từng module, tự suy ra từ chính bản ghi trong `records` đã được
// getRecords() lọc theo ngày/phòng ban ở trên) + tự chọn cột hiển thị/xuất Excel. Đặt NGAY DƯỚI khối
// thống kê (tổng số/tình trạng/theo phòng ban), KHÔNG thay thế — chỉ bổ sung khả năng xem/lọc từng hồ
// sơ đơn lẻ thay vì chỉ số tổng hợp.
// Kiến trúc: renderReportDetailSection() vẽ TOÀN BỘ khối (bộ lọc + bảng chọn cột + bảng kết quả) khi
// đổi tab/đổi bộ lọc trên cùng (ngày/phòng ban) — lúc đó rebuild input cũng không sao vì người dùng vừa
// thao tác 1 control khác (mất focus ô lọc chi tiết không đáng kể). Khi gõ/chọn NGAY TRONG bộ lọc chi
// tiết, chỉ gọi renderReportDetailResultsOnly() để thay mỗi phần bảng kết quả (#reportDetailResultsWrap),
// giữ nguyên các input lọc để không mất focus/con trỏ đang gõ dở (theo đúng khuôn renderApprovalHub()
// đọc input.value trực tiếp thay vì render lại input đó).
let reportDetailContext = { moduleKey: null, records: [], columns: [], config: null };
const reportDetailFilterValues = {}; // moduleKey -> { [colKey]: string | {min,max} | {from,to} }
const reportDetailSelectedCols = {}; // moduleKey -> string[] (thứ tự cột đang hiển thị/xuất)

// Nhãn tiếng Việt cho các trường thường gặp ở nhiều module — trường lạ không có trong danh sách này sẽ
// tự tách theo chữ hoa (humanizeReportFieldKey) thay vì làm hỏng cả bảng.
const REPORT_FIELD_LABELS = {
  code: 'Mã hồ sơ', title: 'Tiêu đề', name: 'Tên', dept: 'Phòng ban', __status: 'Trạng thái',
  status: 'Trạng thái', approvalStatus: 'Trạng thái duyệt', paymentStatus: 'Trạng thái thanh toán',
  subType: 'Phân hệ', type: 'Loại', amount: 'Số tiền', createdAt: 'Ngày tạo', createdBy: 'Người tạo',
  startDate: 'Ngày bắt đầu', endDate: 'Ngày kết thúc', deadline: 'Hạn hoàn thành', room: 'Phòng họp',
  driverName: 'Người lái xe', plateNumber: 'Biển số xe', destination: 'Điểm đến', purpose: 'Mục đích',
  assignee: 'Người phụ trách', reason: 'Lý do', note: 'Ghi chú', content: 'Nội dung', qty: 'Số lượng',
  quantity: 'Số lượng', price: 'Đơn giá', jobTitle: 'Chức danh', username: 'Tài khoản', fullName: 'Họ tên',
  // Kiểm Soát Hàng Hóa (shelfRecords, 11/2026, theo yêu cầu người dùng: nhãn cột ở mục "📋 Kiểm Soát Hàng
  // Hóa" trong Báo Cáo chưa đẹp tiếng Việt — ví dụ "productName" tự tách thành "Product name") — xem
  // renderShelfReportTable()/module-vanhanh.js cho bảng chi tiết tương tự ở ngay trong tab Kiểm Soát Hàng
  // Hóa (cùng nhãn, 2 nơi nên khớp nhau).
  productName: 'Tên hàng', maHang: 'Mã hàng', maVach: 'Mã vạch', shelfLocationCode: 'Mã quầy kệ',
  shelfLocationName: 'Tên quầy kệ', expiryDate: 'Hạn sử dụng', creatorName: 'Người ghi nhận',
  lastScannedAt: 'Lần quét gần nhất'
};

function humanizeReportFieldKey(key) {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^_+/, '');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// Các trường KHÔNG đưa vào bộ lọc/bảng chi tiết — object/array lồng nhau (lịch sử, file đính kèm, mặt
// hàng...) không phải kiểu dữ liệu đơn (scalar) nên tự động bị loại ở buildReportDetailColumns() (chỉ
// nhận string/number/boolean), danh sách dưới đây chỉ để loại thêm vài trường scalar nhưng không có ý
// nghĩa lọc/hiển thị (id nội bộ, url file...).
// shelfLocationId (số nội bộ, đã có shelfLocationCode/shelfLocationName đủ đọc), clientRecordId (chỉ
// phục vụ chống trùng lúc đồng bộ offline, không có ý nghĩa báo cáo) — 2 trường bổ sung riêng cho
// shelfRecords (11/2026). KHÔNG loại "creator" (username thô) dù shelfRecords đã có creatorName — field
// này dùng CHUNG tên cho ~45 module khác (creatorField:'creator', lib/createValidation.js), loại bỏ ở
// đây sẽ ẩn mất "người tạo" ở các module KHÔNG có creatorNameField riêng (VD contracts) — ngoài phạm vi
// yêu cầu (chỉ sửa nhãn cho shelfRecords), không tự ý mở rộng.
const REPORT_FIELD_EXCLUDE_KEYS = new Set([
  'qtyDropDay', 'qtyDropSum', 'qtyCountBase', 'qtyNewBase', 'soldOutQty', 'soldOutAt', 'soldOutStock', 'soldOutSince', 'qtySettledFor', 'qtySettledBase', // mốc nội bộ để chia số bán (Ghi Nhận Trên Kệ)
 'id', 'password', 'passwordHash', 'fileUrl', 'pdfFileUrl', 'avatarUrl', 'photoUrl', 'signatureUrl', 'shelfLocationId', 'clientRecordId']);

function inferReportFieldType(key, values) {
  const nonNull = values.filter(v => v !== null && v !== undefined && v !== '');
  if (!nonNull.length) return 'text';
  if (nonNull.every(v => typeof v === 'boolean')) return 'select';
  if (nonNull.every(v => typeof v === 'number')) return 'number';
  if (/status$/i.test(key)) return 'select';
  if (/(date|at)$/i.test(key) && nonNull.every(v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v))) return 'date';
  const uniq = new Set(nonNull.map(String));
  if (uniq.size > 0 && uniq.size <= 15 && uniq.size < nonNull.length) return 'select';
  return 'text';
}

function buildReportDetailColumns(moduleKey, records, config) {
  const cols = [];
  const excludeRawKeys = new Set();
  if (config.statusOf) {
    const options = (config.statusBuckets || [['PENDING', 'Đang chờ duyệt'], ['APPROVED', 'Đã phê duyệt'], ['REJECTED', 'Bị từ chối']]).map(b => [b[0], b[1]]);
    cols.push({ key: '__status', label: REPORT_FIELD_LABELS.__status, type: 'select', options, getValue: r => config.statusOf(r) });
    excludeRawKeys.add('status'); excludeRawKeys.add('approvalStatus');
  }

  const sampleSize = Math.min(records.length, 300);
  const valuesByKey = {};
  // customData: object lồng chứa các trường tuỳ biến do Biểu Mẫu (module-core.js CORE_FIELD_MANIFEST)
  // sinh ra — không có tên cố định nên phải quét riêng, không lọt qua vòng Object.keys(r) ở trên (bị
  // loại vì typeof là 'object'). Gộp vào cùng valuesByKey với tiền tố "customData." để không trùng tên
  // với trường gốc cùng cấp, rồi build cột y hệt các trường scalar thường.
  for (let i = 0; i < sampleSize; i++) {
    const r = records[i];
    Object.keys(r).forEach(k => {
      if (excludeRawKeys.has(k) || REPORT_FIELD_EXCLUDE_KEYS.has(k) || k.startsWith('_')) return;
      const v = r[k];
      const t = typeof v;
      if (v !== null && v !== undefined && t !== 'string' && t !== 'number' && t !== 'boolean') return;
      (valuesByKey[k] = valuesByKey[k] || []).push(v);
    });
    if (r.customData && typeof r.customData === 'object') {
      Object.keys(r.customData).forEach(ck => {
        const v = r.customData[ck];
        const t = typeof v;
        if (v !== null && v !== undefined && t !== 'string' && t !== 'number' && t !== 'boolean') return;
        const key = 'customData.' + ck;
        (valuesByKey[key] = valuesByKey[key] || []).push(v);
      });
    }
  }

  Object.keys(valuesByKey).forEach(k => {
    const isCustom = k.startsWith('customData.');
    const subKey = isCustom ? k.slice('customData.'.length) : k;
    const getValue = isCustom ? (r => r.customData ? r.customData[subKey] : undefined) : (r => r[k]);
    cols.push({ key: k, label: REPORT_FIELD_LABELS[k] || humanizeReportFieldKey(subKey), type: inferReportFieldType(k, valuesByKey[k]), getValue });
  });

  cols.forEach(c => {
    if (c.type === 'select' && !c.options) {
      const uniq = [...new Set(records.map(r => c.getValue(r)).filter(v => v !== null && v !== undefined && v !== ''))].sort();
      c.options = uniq.map(v => [v, typeof v === 'boolean' ? (v ? 'Có' : 'Không') : reportDateText(c.key, v) ?? String(v)]);
    }
  });

  const PRIORITY = ['code', '__status', 'title', 'name', 'dept', 'subType', 'type', 'amount', 'createdAt', 'startDate', 'endDate', 'deadline'];
  cols.sort((a, b) => {
    const ai = PRIORITY.indexOf(a.key), bi = PRIORITY.indexOf(b.key);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    return a.label.localeCompare(b.label, 'vi');
  });
  return cols;
}

const REPORT_DAY_ONLY = /^(expiryDate|deliveryDate|expectedOpenDate)$/; // nhập bằng ô chỉ có ngày nhưng lưu kèm 00:00 giờ quốc tế: không hiện giờ
// Ngày lưu kiểu năm trước thì ghi ngày/tháng/năm (v33.58). Mốc giờ quốc tế (có Z) đổi sang giờ Việt Nam. Không phải ngày thì trả null.
function reportDateText(key, v) {
  if (typeof v !== 'string' || /(code|number|no)$/i.test(key)) return null; // mã, số hiệu có thể trùng dạng ngày
  const m = /^(\d{4})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01])(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z)?)?)?$/.exec(v); if (!m) return null;
  if (!m[3]) return /month/i.test(key) ? `${m[2]}/${m[1]}` : null;
  if (!m[5]) return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}` : ''}`;
  const t = Date.parse(v); if (Number.isNaN(t)) return null; const s = new Date(t + 7 * 3600e3).toISOString(); return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}${REPORT_DAY_ONLY.test(key) ? '' : ` ${s.slice(11, 16)}`}`;
}
// Ngày để lọc phải trùng ngày đang hiện trên bảng.
function reportDayOf(key, v) { const d = reportDateText(key, v), m = d && /^(\d{2})\/(\d{2})\/(\d{4})/.exec(d); return m ? `${m[3]}-${m[2]}-${m[1]}` : String(v).slice(0, 10); }

function formatReportDetailValue(col, v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'boolean') return v ? 'Có' : 'Không';
  if (col.type === 'number') return Number(v).toLocaleString('vi-VN');
  return reportDateText(col.key, v) ?? String(v);
}

function applyReportDetailFilters(records, columns, filters) {
  if (!filters) return records;
  return records.filter(r => columns.every(col => {
    const f = filters[col.key];
    if (col.type === 'number') {
      if (!f || ((f.min === undefined || f.min === '') && (f.max === undefined || f.max === ''))) return true;
      const num = col.getValue(r);
      if (typeof num !== 'number' || Number.isNaN(num)) return false;
      if (f.min !== undefined && f.min !== '' && num < parseFloat(f.min)) return false;
      if (f.max !== undefined && f.max !== '' && num > parseFloat(f.max)) return false;
      return true;
    }
    if (col.type === 'date') {
      if (!f || (!f.from && !f.to)) return true;
      const v = col.getValue(r);
      if (!v) return false;
      const vDate = reportDayOf(col.key, v);
      if (f.from && vDate < f.from) return false;
      if (f.to && vDate > f.to) return false;
      return true;
    }
    if (!f) return true;
    const v = col.getValue(r);
    if (col.type === 'select') return String(v ?? '') === String(f);
    const q = String(f).toLowerCase(); return String(v ?? '').toLowerCase().includes(q) || formatReportDetailValue(col, v).toLowerCase().includes(q);
  }));
}

function buildReportDetailFilterControlHTML(moduleKey, col) {
  const base = `rdf_${moduleKey}_${col.key}`;
  const fv = (reportDetailFilterValues[moduleKey] && reportDetailFilterValues[moduleKey][col.key]) || null;
  if (col.type === 'select') {
    const cur = typeof fv === 'string' ? fv : '';
    return `<select id="${base}" data-op-change="onReportDetailFilterInput" data-arg0="${moduleKey}" data-arg1="${col.key}" data-arg2="select" class="w-full border p-1 rounded text-[11px] bg-white">
      <option value="">-- Tất cả --</option>
      ${col.options.map(([v, l]) => `<option value="${escapeHtml(String(v))}" ${cur === String(v) ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
    </select>`;
  }
  if (col.type === 'number') {
    const min = (fv && fv.min !== undefined) ? fv.min : '';
    const max = (fv && fv.max !== undefined) ? fv.max : '';
    return `<div class="flex gap-1">
      <input type="number" id="${base}_min" value="${escapeHtml(String(min))}" data-op-input="onReportDetailFilterInput" data-arg0="${moduleKey}" data-arg1="${col.key}" data-arg2="number" placeholder="Từ" class="w-1/2 border p-1 rounded text-[11px]">
      <input type="number" id="${base}_max" value="${escapeHtml(String(max))}" data-op-input="onReportDetailFilterInput" data-arg0="${moduleKey}" data-arg1="${col.key}" data-arg2="number" placeholder="Đến" class="w-1/2 border p-1 rounded text-[11px]">
    </div>`;
  }
  if (col.type === 'date') {
    const from = (fv && fv.from) || '';
    const to = (fv && fv.to) || '';
    return `<div class="flex gap-1">
      <input type="date" id="${base}_from" value="${escapeHtml(from)}" data-op-change="onReportDetailFilterInput" data-arg0="${moduleKey}" data-arg1="${col.key}" data-arg2="date" class="w-1/2 border p-1 rounded text-[11px]">
      <input type="date" id="${base}_to" value="${escapeHtml(to)}" data-op-change="onReportDetailFilterInput" data-arg0="${moduleKey}" data-arg1="${col.key}" data-arg2="date" class="w-1/2 border p-1 rounded text-[11px]">
    </div>`;
  }
  const cur = typeof fv === 'string' ? fv : '';
  return `<input type="text" id="${base}" value="${escapeHtml(cur)}" data-op-input="onReportDetailFilterInput" data-arg0="${moduleKey}" data-arg1="${col.key}" data-arg2="text" placeholder="Tìm ${escapeHtml(col.label.toLowerCase())}..." class="w-full border p-1 rounded text-[11px]">`;
}

function onReportDetailFilterInput(moduleKey, colKey, type) {
  const base = `rdf_${moduleKey}_${colKey}`;
  reportDetailFilterValues[moduleKey] = reportDetailFilterValues[moduleKey] || {};
  if (type === 'number') {
    const min = document.getElementById(base + '_min')?.value ?? '';
    const max = document.getElementById(base + '_max')?.value ?? '';
    reportDetailFilterValues[moduleKey][colKey] = { min, max };
  } else if (type === 'date') {
    const from = document.getElementById(base + '_from')?.value ?? '';
    const to = document.getElementById(base + '_to')?.value ?? '';
    reportDetailFilterValues[moduleKey][colKey] = { from, to };
  } else {
    reportDetailFilterValues[moduleKey][colKey] = document.getElementById(base)?.value ?? '';
  }
  renderReportDetailResultsOnly(moduleKey);
}

function onReportDetailColumnToggle(moduleKey, colKey, checked) {
  const sel = reportDetailSelectedCols[moduleKey] || [];
  reportDetailSelectedCols[moduleKey] = checked ? [...sel.filter(k => k !== colKey), colKey] : sel.filter(k => k !== colKey);
  renderReportDetailResultsOnly(moduleKey);
}
function onReportDetailColumnToggleFromCheckbox(moduleKey, colKey, checkboxEl) {
  onReportDetailColumnToggle(moduleKey, colKey, checkboxEl.checked);
}

function resetReportDetailFilters(moduleKey) {
  reportDetailFilterValues[moduleKey] = {};
  const container = document.getElementById('reportsContent');
  if (container) renderModuleReport(moduleKey, container, ++reportsRenderSeq);
}

function buildReportDetailResultsHTML(moduleKey) {
  const ctx = reportDetailContext;
  if (!ctx || ctx.moduleKey !== moduleKey) return '';
  const filtered = applyReportDetailFilters(ctx.records, ctx.columns, reportDetailFilterValues[moduleKey]);
  const selectedKeys = reportDetailSelectedCols[moduleKey] || [];
  const selectedCols = selectedKeys.map(k => ctx.columns.find(c => c.key === k)).filter(Boolean);

  if (!selectedCols.length) {
    return `<p class="text-xs text-gray-500 italic p-3">Chọn ít nhất 1 trường ở trên để xem bảng kết quả.</p>`;
  }

  const MAX_ROWS = 500;
  const rowsToShow = filtered.slice(0, MAX_ROWS);
  return `
    <div class="text-[11px] text-gray-600 mb-1">Tìm thấy <span class="font-bold">${filtered.length.toLocaleString('vi-VN')}</span> hồ sơ khớp bộ lọc${filtered.length > MAX_ROWS ? ` (chỉ hiện ${MAX_ROWS} dòng đầu — xuất Excel để lấy đủ)` : ''}.</div>
    <div class="overflow-x-auto border rounded">
      <table class="w-full border-collapse text-[11px]">
        <thead><tr class="bg-gray-100 text-left">${selectedCols.map(c => `<th class="border p-1.5">${escapeHtml(c.label)}</th>`).join('')}</tr></thead>
        <tbody>${rowsToShow.length ? rowsToShow.map(r => `<tr>${selectedCols.map(c => `<td class="border p-1.5">${escapeHtml(formatReportDetailValue(c, c.getValue(r)))}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${selectedCols.length}" class="text-center p-4 text-gray-500 italic">Không có hồ sơ nào khớp bộ lọc.</td></tr>`}</tbody>
      </table>
    </div>
  `;
}

function renderReportDetailResultsOnly(moduleKey) {
  const wrap = document.getElementById('reportDetailResultsWrap');
  if (wrap) wrap.innerHTML = buildReportDetailResultsHTML(moduleKey);
}

function exportReportDetailExcel(moduleKey) {
  const ctx = reportDetailContext;
  if (!ctx || ctx.moduleKey !== moduleKey) return;
  const selectedKeys = reportDetailSelectedCols[moduleKey] || [];
  const cols = selectedKeys.map(k => ctx.columns.find(c => c.key === k)).filter(Boolean);
  if (!cols.length) return alert('Vui lòng chọn ít nhất 1 trường để xuất.');
  const filtered = applyReportDetailFilters(ctx.records, ctx.columns, reportDetailFilterValues[moduleKey]);
  const columns = cols.map(c => ({ header: c.label, key: c.key, width: 22 }));
  const dataRows = filtered.map(r => {
    const row = {};
    cols.forEach(c => { row[c.key] = formatReportDetailValue(c, c.getValue(r)); });
    return row;
  });
  downloadXlsxFromServer(`BaoCaoChiTiet_${moduleKey}_${new Date().toISOString().slice(0, 10)}.xlsx`, ('ChiTiet_' + moduleKey).slice(0, 31), columns, dataRows);
}

