// server.js — Điểm khởi chạy chính của ứng dụng VPDT (Văn Phòng Điện Tử)
require('dotenv').config();

// Nhật Ký Lỗi Hệ Thống (10/2026, xem lib/errorLogCapture.js) — bọc console.error()/console.warn() toàn
// cục + bắt uncaughtException/unhandledRejection, ghi thêm vào dbo.ErrorLogs (lib/errorLogStore.js) mà
// KHÔNG cần sửa 175+ lời gọi console.error() rải rác khắp lib/routes/. Gọi SỚM NHẤT có thể (ngay sau
// dotenv, trước mọi require khác) để bắt được cả lỗi phát sinh lúc khởi động (kết nối SQL Server...).
require('./lib/errorLogCapture').installErrorLogCapture();

const express = require('express');
require('./lib/asyncRouteGuard').installAsyncRouteGuard();
const compression = require('compression');
const cookieParser = require('cookie-parser');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const https = require('https');
// Chứng chỉ TLS tải lên qua Hệ Thống > Quản Trị > Chứng Chỉ TLS (10/2026, xem routes/adminTlsCert.js) —
// cho phép server TỰ phục vụ HTTPS (không qua Nginx) ở track triển khai PM2-only. Xem start() dưới cùng.
const tlsCertManager = require('./lib/tlsCertManager');
// Chứng chỉ CA nội bộ được "tin cậy" cho các lượt GỌI RA NGOÀI qua HTTPS (10/2026, xem
// lib/trustedCaManager.js + routes/adminTrustedCa.js) — HƯỚNG NGƯỢC LẠI với tlsCertManager ở trên (đây
// là server tự làm CLIENT gọi sang hệ thống khác, không phải server tự phục vụ HTTPS).
const trustedCaManager = require('./lib/trustedCaManager');
const securityHeaders = require('./lib/securityHeaders');
const { version: APP_VERSION } = require('./package.json');
const { getPool } = require('./db');
const { seedDefaults } = require('./seedDefaults');
const { requireAuth, blockIfMustChangePassword, verifyToken, COOKIE_NAME } = require('./lib/auth');
// Kiểm quyền truy cập file đính kèm — dùng CHUNG với routes/download.js, xem chú thích ở /uploads bên dưới.
const { uploadsAuthz } = require('./lib/fileAuthz');
const authRoutes = require('./routes/auth');
const dataRoutes = require('./routes/data');
const approvalsRoutes = require('./routes/approvals');
const reportsRoutes = require('./routes/reports');
const workflowRoutes = require('./routes/workflow');
const createRoutes = require('./routes/create');
const meetingActionsRoutes = require('./routes/meetingActions');
const recordsRoutes = require('./routes/records');
const systemLogRoutes = require('./routes/systemLog');
const errorLogRoutes = require('./routes/errorLog');
const uploadRoutes = require('./routes/upload');
const emailRoutes = require('./routes/email');
const vppCatalogRoutes = require('./routes/vppCatalog');
const priceFileRoutes = require('./routes/priceFile');
const trainingRosterRoutes = require('./routes/trainingRoster');
const trainingPlanImportRoutes = require('./routes/trainingPlanImport');
const trainingTestImportRoutes = require('./routes/trainingTestImport');
const adminExportRoutes = require('./routes/adminExport');
const workflowAuditRoutes = require('./routes/workflowAudit');
const userAuditRoutes = require('./routes/userAudit');
const systemAuditRoutes = require('./routes/systemAudit');
const hrProfileAuditRoutes = require('./routes/hrProfileAudit');
const hrUsernameMappingRoutes = require('./routes/hrUsernameMapping');
const adminTlsCertRoutes = require('./routes/adminTlsCert');
const adminTrustedCaRoutes = require('./routes/adminTrustedCa');
const orgChartRoutes = require('./routes/orgChart');
const employeeProfileRoutes = require('./routes/employeeProfile');
const adminCatalogRoutes = require('./routes/adminCatalog');
const positionTypesRoutes = require('./routes/positionTypes');
const objectCatalogImportRoutes = require('./routes/objectCatalogImport');
const uniformStockInImportRoutes = require('./routes/uniformStockInImport');
const shiftRosterImportRoutes = require('./routes/shiftRosterImport');
const mixedApprovalExcelImportRoutes = require('./routes/mixedApprovalExcelImport');
const workflowExcelImportRoutes = require('./routes/workflowExcelImport');
const approvalGroupsExcelImportRoutes = require('./routes/approvalGroupsExcelImport');
const storeCatalogImportRoutes = require('./routes/storeCatalogImport');
const shelfStockRoutes = require('./routes/shelfStock');
const stocktakeRoutes = require('./routes/stocktake');
const operationImportRoutes = require('./routes/operationImport');
const operationOrderApiSyncRoutes = require('./routes/operationOrderApiSync');
const inventorySyncAdminRoutes = require('./routes/inventorySyncAdmin');
const dsmartWholesalePriceRoutes = require('./routes/dsmartWholesalePrice');
const { isSchedulerInstance } = require('./lib/clusterInstance');
const pwaManifestRoutes = require('./routes/pwaManifest');
const budgetTemplateImportRoutes = require('./routes/budgetTemplateImport');
const downloadRoutes = require('./routes/download');
const trashRoutes = require('./routes/trash');
const externalAuthAdminRoutes = require('./routes/externalAuthAdmin');
const externalAuthVerifyRoutes = require('./routes/externalAuthVerify');
const attendanceClockAdminRoutes = require('./routes/attendanceClockAdmin');
const attendanceClockPunchRoutes = require('./routes/attendanceClockPunch');
const attendanceBoardRoutes = require('./routes/attendanceBoard');
const notificationsRoutes = require('./routes/notifications');
const payrollRoutes = require('./routes/payroll');
const checklistRoutes = require('./routes/checklist');
const checklistImportRoutes = require('./routes/checklistImport');
const budgetLinesImportRoutes = require('./routes/budgetLinesImport');
const laborContractImportRoutes = require('./routes/laborContractImport');
const hrProcessImportRoutes = require('./routes/hrProcessImport');
const purchasingRoutes = require('./routes/purchasing');
const { isCaptchaEnabled, generateCaptcha } = require('./lib/captcha');
const { checkContractExpiryReminders } = require('./jobs/contractExpiryReminder');
const { checkApprovalOverdueReminders } = require('./jobs/approvalOverdueReminder');
const { checkLicenseExpiryReminders } = require('./jobs/licenseExpiryReminder');
const { checkLaborContractExpiryReminders } = require('./jobs/laborContractExpiryReminder');
const { checkItServiceRenewalReminders } = require('./jobs/itServiceRenewalReminder');
const { checkDiskSpace } = require('./jobs/diskSpaceMonitor');
const { checkWorkflowApproverGaps } = require('./jobs/workflowApproverGapAudit');
const { checkFlowApproverGone } = require('./jobs/flowApproverGone');
const { runProfileAutoLink } = require('./jobs/profileAutoLink');
const { runEventInviteMail } = require('./jobs/eventInviteMail');
const { runEmploymentEnd } = require('./jobs/employmentEnd');
const { runChecklistDraftReminder } = require('./jobs/checklistDraftReminder');
const { runTaskDeadlineReminder } = require('./jobs/taskDeadlineReminder');
const { runChecklistDeadlineReminder } = require('./jobs/checklistDeadlineReminder');
const { checkUserAccountGaps } = require('./jobs/userAccountGapAudit');
const { checkSystemHealthGaps } = require('./jobs/systemHealthAudit');
const { checkHrProfileGaps } = require('./jobs/hrProfileGapAudit');
const { cleanupOrphanedUploads } = require('./jobs/orphanedUploadsCleanup');
const { checkHrTaskOverdueReminders } = require('./jobs/hrTaskOverdueReminder');
const { checkShelfStockThresholdAlerts } = require('./jobs/shelfStockThresholdAlert');
const { checkShelfStockReconDigestAlerts } = require('./jobs/shelfStockReconDigestAlert');
const { syncSystemInventory } = require('./jobs/inventorySync');
const { syncTodaySalesQuantity } = require('./jobs/salesQuantitySync');
const { syncDailySalesHistory } = require('./jobs/salesQuantityDailySync');
const { runAttendanceSync } = require('./jobs/attendanceClockSync');
const { runExplainReminder } = require('./jobs/attendanceExplainReminder');
const { runFlexReminder } = require('./jobs/flexHoursReminder');
const { archiveOldPunches } = require('./jobs/attendancePunchArchive');
const { resumePriceSyncs } = require('./jobs/priceSync');
const { runShelfAutoSoldOutIfNewSales } = require('./jobs/shelfAutoSoldOut');
const { runDsmartAutoDeleteIfNeeded } = require('./jobs/dsmartAutoDeleteExpiredPrices');
const { runDsmartAutoApplyScheduledPrices } = require('./jobs/dsmartAutoApplyScheduledPrices');
const { runDsmartRetryStoreFanOutQueue } = require('./jobs/dsmartRetryStoreFanOutQueue');
const { syncOperationOrdersToDsmart16 } = require('./jobs/operationOrderApiSync');
const { ensureLeaveBalancesForCurrentYear } = require('./jobs/leaveBalanceYearRollover');
const { retryLeaveEffects } = require('./jobs/leaveEffectsRetry');
const { addHolidayShifts } = require('./jobs/holidayShiftOvertime');
const { runSalaryChanges } = require('./jobs/laborContractSalaryChange');
const { checkWorkStatusAutoRevert } = require('./jobs/workStatusAutoRevert');
const { checkReportPeriodDeadlineReminders } = require('./jobs/reportPeriodDeadlineReminder');
const { checkPaymentDeadlineReminders } = require('./jobs/paymentDeadlineReminder');
const { checkItApprovalDeadlineReminders } = require('./jobs/itApprovalDeadlineReminder');
const { migrateLegacyViewScopeViewers } = require('./jobs/legacyViewScopeMigration');
const { backfillUniformSlipCodes } = require('./jobs/uniformSlipCodeBackfill');
const { migrateLegacyShelfStockThresholds } = require('./jobs/legacyShelfStockThresholdMigration');

const app = express();
const PORT = process.env.PORT || 3000;

// 'trust proxy' — CHỈ bật khi server chạy SAU một reverse proxy thật (ví dụ Nginx theo hướng dẫn
// deploy, mục 8). Mặc định TẮT (không đặt biến môi trường) để tránh lỗ hổng giả mạo IP: rate-limit +
// khoá tài khoản khi đăng nhập sai nhiều lần (routes/auth.js) dựa vào req.ip — nếu bật 'trust proxy' khi
// server không thực sự đứng sau proxy, kẻ tấn công có thể tự đặt header X-Forwarded-For để giả IP khác
// nhau mỗi lần, né được giới hạn. Đặt TRUST_PROXY=1 trong .env nếu deploy đúng 1 lớp Nginx phía trước.
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? true : parseInt(process.env.TRUST_PROXY, 10));
}

// CORS — whitelist tường minh qua ALLOWED_ORIGINS (.env, phân tách bằng dấu phẩy). Trước đây KHÔNG hề
// cấu hình gì (không phải "mở toang *" — Express không tự thêm header CORS nào nên trình duyệt áp
// same-origin mặc định — nhưng đó là an toàn NGẪU NHIÊN, không tường minh). Mặc định KHÔNG đặt biến
// này thì vẫn giữ nguyên hành vi cũ (chỉ same-origin, không có Origin nào được whitelist) — chỉ khi
// cần 1 frontend khác domain gọi tới (hiện chưa có) mới cần khai báo. KHÔNG BAO GIỜ dùng "*": ứng dụng
// xác thực bằng cookie (Allow-Credentials bắt buộc true), origin "*" + credentials bị chính trình
// duyệt từ chối, và nếu cho qua được thì tương đương vô hiệu hoá same-origin policy hoàn toàn.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, If-Match');
    return res.sendStatus(204);
  }
  next();
});

// Nén gzip cho MỌI response văn bản (HTML/JS/JSON) — trước đây KHÔNG có tầng nén nào (cả ở Node lẫn
// Nginx mẫu ở HUONG_DAN_DEPLOY_UBUNTU.md mục 9b đều chưa bật gzip), nên public/index.html (đã hơn
// 1.3MB do gộp rất nhiều module vào 1 file HTML/JS duy nhất qua nhiều đợt tính năng) và snapshot JSON
// trả về từ GET /api/data đều truyền qua mạng NGUYÊN VĂN không nén — đây là nguyên nhân hợp lý nhất
// khiến ứng dụng "vào chậm dần" theo thời gian khi file càng lớn, không phải do riêng 1 đợt cập nhật
// nào. compression() nén tự động khi client gửi "Accept-Encoding: gzip" (mọi trình duyệt hiện đại),
// giảm được ~70-85% dung lượng với nội dung dạng text như HTML/JS/JSON — không đổi nội dung phản hồi,
// chỉ nén trên đường truyền.
app.use(compression());

app.use(securityHeaders);

// Tài liệu/hồ sơ không còn nhúng base64 trong JSON — file đính kèm được tải lên qua
// POST /api/upload và lưu ra ổ đĩa (thư mục uploads/), collection JSON chỉ giữ fileUrl.
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
app.use(cookieParser());

// Rate limit TOÀN CỤC cho mọi /api/* — trước đây chỉ có /api/auth/login (routes/auth.js) được giới
// hạn, mọi API còn lại (đọc/ghi dữ liệu, tải file, gửi email...) không giới hạn tần suất, 1 tài khoản
// hợp lệ (dù quyền thấp) vẫn có thể gọi API dồn dập không giới hạn. Ngưỡng đủ rộng cho thao tác bình
// thường của 1 người dùng thật (SPA tải nhiều đợt dữ liệu khi chuyển tab/lọc/tìm kiếm) nhưng vẫn chặn
// được lạm dụng bằng script. Route nhạy cảm hơn (login, upload, gửi email) đã/sẽ có limiter RIÊNG chặt
// hơn nằm chồng lên (xem routes/auth.js, routes/upload.js, routes/email.js).
//
// Khoá theo USERNAME đã đăng nhập (giải mã thẳng từ cookie JWT, KHÔNG tra DB — chỉ để định danh, việc
// xác thực thật vẫn do requireAuth() lo sau) thay vì theo IP khi có phiên hợp lệ — nhiều người dùng
// thật trong cùng công ty thường ra Internet qua CHUNG 1 IP (NAT văn phòng), khoá thuần theo IP dễ
// khiến cả văn phòng cùng bị tính chung 1 hạn mức, người này dùng nhiều thì người khác bị chặn oan.
// Chưa có/không còn phiên hợp lệ (trước khi đăng nhập, hoặc token đã hết hạn) thì rơi về khoá theo IP
// như cũ (ipKeyGenerator() chuẩn hoá đúng theo IPv4/IPv6, tránh cảnh báo/đụng độ dải mạng của thư viện).
const globalApiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Bạn đang gửi quá nhiều yêu cầu, vui lòng thử lại sau ít phút.' },
  keyGenerator: (req, res) => {
    const token = req.cookies?.[COOKIE_NAME];
    if (token) {
      try {
        const payload = verifyToken(token);
        if (payload?.sub) return `u:${payload.sub}`;
      } catch { /* token hết hạn/không hợp lệ — rơi về khoá theo IP bên dưới */ }
    }
    return ipKeyGenerator(req.ip);
  }
});
app.use('/api', globalApiRateLimiter);

// API — /api/auth (đăng nhập/đăng xuất) đứng ngoài yêu cầu đăng nhập vì đó CHÍNH LÀ chỗ đăng nhập;
// mọi API còn lại bắt buộc có phiên hợp lệ (requireAuth) — trước đây hoàn toàn không có bước này.
app.use('/api/auth', authRoutes);
app.use('/api/data', dataRoutes);
// Endpoint polling nhẹ cho "Hộp Thư Phê Duyệt tự làm mới, không cần F5" — router tự áp requireAuth bên
// trong (khớp routes/data.js), xem chú thích đầy đủ ở routes/approvals.js.
app.use('/api/approvals', approvalsRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/workflow', workflowRoutes);
app.use('/api/create', createRoutes);
app.use('/api/meetings', meetingActionsRoutes);
app.use('/api/records', recordsRoutes);
app.use('/api/log', systemLogRoutes);
app.use('/api/error-log', errorLogRoutes);
app.use('/api/upload', requireAuth, blockIfMustChangePassword, uploadRoutes);
app.use('/api/send-email', requireAuth, blockIfMustChangePassword, emailRoutes);
app.use('/api/vpp', vppCatalogRoutes);
app.use('/api/it-price', priceFileRoutes);
app.use('/api/training', trainingRosterRoutes);
app.use('/api/training', trainingPlanImportRoutes);
app.use('/api/training', trainingTestImportRoutes);
app.use('/api/admin', adminExportRoutes);
app.use('/api/admin/tls-cert', adminTlsCertRoutes);
app.use('/api/admin/trusted-ca', adminTrustedCaRoutes);
app.use('/api/admin/workflow-audit', workflowAuditRoutes);
app.use('/api/admin/user-audit', userAuditRoutes);
app.use('/api/admin/system-audit', systemAuditRoutes);
app.use('/api/admin/username-mapping', hrUsernameMappingRoutes);
app.use('/api/hr/profile-audit', hrProfileAuditRoutes);
app.use('/api/org-chart', orgChartRoutes);
app.use('/api/hr-profile', employeeProfileRoutes);
app.use('/api/admin', adminCatalogRoutes);
// objectCatalogImport: Tải Mẫu/đọc file Nhập Excel cho danh mục dạng object + Vị Trí Làm Việc (10/2026) —
// mỗi route tự gắn requireAuth + gate quyền riêng, CHỈ parse/validate, không ghi CSDL.
app.use('/api/admin', objectCatalogImportRoutes);
app.use('/api/uniform-stock-in', uniformStockInImportRoutes);
// mixedApprovalExcelImport: Tải Mẫu/đọc file Nhập Excel cho "🏬 Quy Trình Đặt Hàng Siêu Thị"/"🏪 QT Giá Bán
// Buôn (Siêu Thị)" (10/2026, lib/mixedApprovalExcel.js) — CHỈ parse/validate, không ghi CSDL (xem chú
// thích đầy đủ ở routes/mixedApprovalExcelImport.js).
app.use('/api/admin', mixedApprovalExcelImportRoutes);
// workflowExcelImportRoutes: Tải Mẫu/đọc file Nhập Excel cho "🛠️ Định Nghĩa Các Mẫu Bước Phê Duyệt"
// (DB.workflows, 10/2026, lib/workflowStepsExcel.js) — CHỈ parse/validate, không ghi CSDL.
app.use('/api/admin', workflowExcelImportRoutes);
// approvalGroupsExcelImportRoutes: Tải Mẫu/đọc file Nhập Excel cho "🖋️ Nhóm Phê Duyệt Trình/HĐ" +
// "🖊️ Nhóm Phê Duyệt Cuối" (10/2026, lib/approvalGroupsExcel.js) — CHỈ parse/validate, không ghi CSDL.
app.use('/api/admin', approvalGroupsExcelImportRoutes);
app.use('/api/admin/position-types', positionTypesRoutes);
app.use('/api/stores', storeCatalogImportRoutes);
// Kiểm Soát Hàng Hóa (Vận Hành, bổ sung sau Phase 1 MVP, 11/2026) — sửa/ngừng dùng Quầy Kệ + Ngưỡng Tồn
// (withLockedRecordForCollection, tự đối chiếu dept trong lock) + nhập Excel Quầy Kệ (chỉ xem trước).
app.use('/api/shelf-stock', shelfStockRoutes);
app.use('/api/stocktake', stocktakeRoutes);
app.use('/api/operation', operationImportRoutes);
app.use('/api/operation', operationOrderApiSyncRoutes);
app.use('/api/inventory', inventorySyncAdminRoutes);
app.use('/api/dsmart-price', dsmartWholesalePriceRoutes);
app.use('/api/budget', budgetTemplateImportRoutes);
// /api/admin/external-api-keys: router tự áp requireAuth + kiểm admin bên trong (khớp routes/adminCatalog.js).
app.use('/api/admin/external-api-keys', externalAuthAdminRoutes);
// /api/external: KHÔNG mount requireAuth — caller là hệ thống ngoài, tự xác thực bằng API key riêng
// (header Authorization), xem routes/externalAuthVerify.js. Vẫn nằm dưới globalApiRateLimiter (mount ở
// '/api' phía trên) + có rate-limit + khoá tài khoản riêng của chính route đó.
app.use('/api/external', externalAuthVerifyRoutes);
// /api/admin/attendance-clock-api-keys + /api/attendance: Công & Phép (Nhân Sự, Đợt 3/4) — cùng khuôn 2
// route ExtAuth ngay trên nhưng key RIÊNG cho máy chấm công vật lý (xem routes/attendanceClockAdmin.js
// đầu file cho lý do tách khỏi externalApiKeys). /api/attendance KHÔNG mount requireAuth — caller là
// máy chấm công, tự xác thực bằng API key trong header Authorization.
app.use('/api/admin/attendance-clock-api-keys', attendanceClockAdminRoutes);
app.use('/api/attendance', attendanceClockPunchRoutes);
app.use('/api/attendance-board', attendanceBoardRoutes);
app.use('/api/shift-roster', shiftRosterImportRoutes);
app.use('/api/overtime', require('./routes/overtime'));
app.use('/api/annual-leave', require('./routes/annualLeave'));
app.use('/api/attendance-flow', require('./routes/attendanceFlow'));
app.use('/api/ho-shifts', require('./routes/hoShifts'));
app.use('/api/kpi-review', require('./routes/kpiReview'));
app.use('/api/public/recruit', require('./routes/recruitPublic')); // trang ứng tuyển công khai, không đăng nhập (v33.52)
app.use('/api/recruit', require('./routes/recruit'));
app.use('/api/hr-pin', require('./routes/hrPin')); // mã PIN cá nhân xem lương, hồ sơ, hợp đồng (v33.78)
app.use('/api/doc-report', require('./routes/docReport'));
// Nhân Sự > Lương (Module Lương) + Thông báo trong app dùng chung — xem lib/payroll.js/lib/notifications.js.
app.use('/api/notifications', notificationsRoutes);
app.use('/api/payroll', payrollRoutes);
// Module TOP-LEVEL "Checklist Đánh Giá Siêu Thị" — xem lib/checklist.js cho toàn bộ thiết kế (kiến trúc
// JSON-blob + phân quyền phẳng, không phải theo phòng ban).
app.use('/api/checklist', checklistRoutes);
app.use('/api/purchasing', purchasingRoutes);
// Nhập/tải mẫu Excel câu hỏi checklist (routes/checklistImport.js) — tách riêng vì cần multer, cùng lý do
// routes/trainingTestImport.js tách khỏi routes/training.js.
app.use('/api/checklist', checklistImportRoutes);
// Nhập/tải mẫu Excel Ngân Sách (routes/budgetLinesImport.js) — tách riêng vì cần multer, cùng lý do
// routes/checklistImport.js tách khỏi routes/checklist.js.
app.use('/api/budget-lines', budgetLinesImportRoutes);
// Nhập/tải mẫu Excel Hợp Đồng Lao Động (routes/laborContractImport.js) — tách riêng vì cần multer, cùng
// lý do routes/budgetLinesImport.js tách khỏi routes/records.js.
app.use('/api/labor-contracts', laborContractImportRoutes);
// Nhập/tải mẫu Excel TẠO MỚI hàng loạt Onboarding "Theo Quy Trình" (routes/hrProcessImport.js) — tách
// riêng vì cần multer, cùng lý do routes/laborContractImport.js ở trên.
app.use('/api/hr-processes', hrProcessImportRoutes);
// Route TẢI file đính kèm dùng chung (khác /uploads/ tĩnh bên dưới — chỗ đó dùng để XEM trong Khung Xem
// Bảo Vệ): PDF được đóng dấu watermark trước khi trả về, xem chi tiết ở routes/download.js.
app.use('/api/files/download', requireAuth, blockIfMustChangePassword, downloadRoutes);
app.use('/api/trash', trashRoutes);

// Phục vụ file đính kèm đã tải lên — PHẢI đăng nhập VÀ phải có quyền XEM đúng hồ sơ chứa file đó.
// Trước đây chỉ có requireAuth: BẤT KỲ ai đã đăng nhập (kể cả nhân viên phòng khác hoàn toàn không
// được cấp quyền xem module đó) chỉ cần biết/đoán đúng URL /uploads/<tên-file> là đọc trọn vẹn nội
// dung file, vô hiệu hoá toàn bộ phân quyền theo hồ sơ mà GET /api/files/download đã dựng. URL rất dễ
// lộ (dán vào chat, lịch sử duyệt web, cache trình duyệt của người từng xem hợp lệ, log proxy...).
//
// uploadsAuthz dùng CHUNG lib/fileAuthz.js với routes/download.js, nhưng gọi ở mode 'view' — kiểm theo
// khuôn canView* của từng module, KHÔNG theo cờ "<moduleKey>Download". Đây là điểm mấu chốt: nếu bê
// nguyên phép kiểm của route tải sang đây thì mọi người CHỈ có quyền XEM (không được cấp quyền Tải) sẽ
// bị chặn luôn cả Khung Xem Bảo Vệ — tức là hỏng chức năng xem tài liệu của gần hết người dùng thường.
// Watermark KHÔNG áp dụng ở đây (chỉ route "Tải" mới đóng dấu): Khung Xem Bảo Vệ vẫn nhận file gốc để
// PDF.js/mammoth/exceljs dựng hình như cũ, hành vi hiển thị không đổi.
//
// File không tra ra hồ sơ nào (ảnh đại diện, logo, đính kèm của module chưa rà quyền riêng) vẫn được
// CHO PHÉP — fail-open có chủ ý, giữ đúng hành vi cũ, xem ghi chú ở lib/fileAuthz.js.
app.use('/uploads', requireAuth, blockIfMustChangePassword, uploadsAuthz, express.static(path.join(__dirname, 'uploads')));

// Thư viện vendor lấy thẳng từ node_modules theo đúng bản đã `npm install` — nội dung chỉ đổi khi
// đổi phiên bản package (đi kèm redeploy), nên cache dài hạn được an toàn ở trình duyệt thay vì tải
// lại nguyên file (vài trăm KB - vài MB mỗi thư viện) ở mỗi phiên/mỗi người dùng.
const VENDOR_STATIC_OPTS = { maxAge: '7d', immutable: true };

// Phục vụ PDF.js (tự lưu trên server, không qua CDN) — dùng để vẽ PDF ra <canvas> ở Khung Xem Bảo Vệ
// thay vì plugin PDF gốc của trình duyệt (bị Chrome/Edge chặn khi nằm trong modal có lớp nền mờ, và
// không thể ẩn thanh công cụ In/Tải có sẵn của plugin). Lấy trực tiếp từ node_modules nên luôn khớp
// phiên bản đã cài qua npm, không cần bước copy thủ công.
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'legacy', 'build'), VENDOR_STATIC_OPTS));

// Phục vụ jsPDF + html2canvas (tự lưu trên server, không qua CDN — cùng lý do với pdfjs ở trên) — dùng
// để XUẤT PDF thật ở Báo Cáo Định Kỳ (chụp từng slide đã render sẵn bằng HTML/CSS thành ảnh rồi ghép
// vào 1 file PDF nhiều trang), thay cho cách cũ dùng window.print() qua iframe ẩn (mở hộp thoại in của
// trình duyệt, không phải tải file thật — xem downloadPrPdf() ở index.html).
app.use('/vendor/jspdf', express.static(path.join(__dirname, 'node_modules', 'jspdf', 'dist'), VENDOR_STATIC_OPTS));
app.use('/vendor/html2canvas', express.static(path.join(__dirname, 'node_modules', 'html2canvas', 'dist'), VENDOR_STATIC_OPTS));

// Phục vụ pdf-lib (tự lưu trên server, không qua CDN — cùng lý do với jspdf/html2canvas ở trên) — dùng
// để GHÉP NHIỀU FILE PDF THẬT thành 1 file duy nhất NGAY TRONG trình duyệt người nộp báo cáo (Báo Cáo
// Định Kỳ, entryType 'PDF') trước khi tải lên — giữ nguyên vẹn định dạng/font/vector gốc, khác hẳn cách
// jsPDF+html2canvas ở trên "chụp ảnh" từng slide. pdf-lib đã sẵn là server dependency (đóng dấu watermark
// hợp đồng/tải file, ghép file Báo Cáo Định Kỳ dạng PDF — xem routes/download.js, lib/reportPdfMerge.js)
// nên dùng lại đúng bản đã cài, không cần thêm gì.
app.use('/vendor/pdf-lib', express.static(path.join(__dirname, 'node_modules', 'pdf-lib', 'dist'), VENDOR_STATIC_OPTS));

// Phục vụ exceljs + mammoth (tự lưu trên server, không qua CDN — cùng lý do với pdfjs/jspdf ở trên) —
// dùng để xem trực tiếp file Excel/Word đính kèm NGAY TRONG trình duyệt người xem (Khung Xem Bảo Vệ),
// thay vì chỉ "Tải về" như trước — xử lý HOÀN TOÀN phía trình duyệt, không có bước xử lý nào chạy trên
// máy chủ, nên không tốn thêm tài nguyên server dù có bao nhiêu người xem cùng lúc (giống hệt cách
// PDF.js/jsPDF/html2canvas ở trên đã làm). exceljs đã sẵn là dependency server-side (đọc/ghi Excel cho
// module Văn phòng phẩm + Quản trị) nên dùng lại đúng file .min.js có sẵn, không cần cài thêm gì.
app.use('/vendor/exceljs', express.static(path.join(__dirname, 'node_modules', 'exceljs', 'dist'), VENDOR_STATIC_OPTS));
app.use('/vendor/mammoth', express.static(path.join(__dirname, 'node_modules', 'mammoth'), VENDOR_STATIC_OPTS));

// Phục vụ DOMPurify — lọc HTML do mammoth.js sinh ra (đọc trực tiếp nội dung .docx người dùng tải lên)
// trước khi gán vào innerHTML, chặn XSS nếu ai đó tải lên 1 file .docx được chế để chứa liên kết
// javascript: hoặc thuộc tính sự kiện (onerror=...) trong nội dung. Đã có sẵn qua jspdf (transitive
// dependency) nên khai báo thẳng làm dependency riêng cho rõ ràng, cùng cách làm với jszip ở dưới.
app.use('/vendor/dompurify', express.static(path.join(__dirname, 'node_modules', 'dompurify', 'dist'), VENDOR_STATIC_OPTS));

// Health check (dùng cho giám sát / load balancer / kiểm tra nhanh sau khi deploy). "version" luôn
// trả về ngay cả khi DB lỗi — dùng để xác nhận server đang chạy ĐÚNG bản code vừa deploy (so khớp với
// package.json trên máy), độc lập với tình trạng kết nối SQL Server.
app.get('/api/health', async (req, res) => {
  try {
    await getPool();
    res.json({ status: 'ok', db: 'connected', version: APP_VERSION });
  } catch (err) {
    console.error('⛔ GET /api/health: kết nối DB lỗi:', err.message);
    const isProd = process.env.NODE_ENV === 'production';
    res.status(500).json({
      status: 'error', db: 'disconnected', version: APP_VERSION,
      ...(isProd ? {} : { detail: err.message })
    });
  }
});

// CAPTCHA số ở trang đăng nhập (KHÔNG cần xác thực — phải gọi được TRƯỚC khi đăng nhập, xem
// lib/captcha.js). CHỈ bật khi CAPTCHA_ENABLED=true (.env); tắt thì trả 404 — client dựa vào đó để ẩn
// hẳn khung nhập CAPTCHA, không hiện dở dang. Giới hạn riêng (không dùng chung globalApiRateLimiter bên
// dưới vì route này KHÔNG cần đăng nhập, phải chặn spam sinh mã tràn bộ nhớ độc lập).
const captchaRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Yêu cầu CAPTCHA quá nhiều lần, vui lòng thử lại sau ít phút.' }
});
app.get('/api/captcha', captchaRateLimiter, async (req, res) => {
  if (!isCaptchaEnabled()) return res.status(404).json({ error: 'CAPTCHA chưa được bật' });
  res.json(await generateCaptcha());
});

// manifest.json cho PWA (KHÔNG cần xác thực, xem routes/pwaManifest.js — phải sinh động vì có phần
// "shortcuts" đọc cấu hình admin) — đăng ký TRƯỚC static/catch-all bên dưới để không bị index.html nuốt.
app.use(pwaManifestRoutes);

// Phục vụ file JS client (public/js/*.js) với cache dài hạn ở trình duyệt — an toàn vì mỗi file luôn
// được nạp kèm query string "?v=<version>" (xem renderIndexHtml() bên dưới + loadModuleGroup() ở
// core.js): bản deploy mới tăng version -> URL đổi -> trình duyệt tự tải bản mới, không có rủi ro dùng
// nhầm cache cũ. Đăng ký TRƯỚC static/catch-all bên dưới để header cache riêng này luôn được áp dụng,
// không rơi vào nhánh express.static(public) chung (vốn không đặt Cache-Control).
const JS_STATIC_OPTS = { maxAge: '1y', immutable: true };
app.use('/js', express.static(path.join(__dirname, 'public', 'js'), JS_STATIC_OPTS));

// index.html là file DUY NHẤT phải luôn tải mới (không cache) vì nó là nơi "công bố" version hiện tại
// qua query string gắn vào từng thẻ <script src="/js/...">. Đọc file từ đĩa + thay thế chuỗi ngay khi
// có request (không dùng templating engine, dự án này vốn không có) thay vì để express.static phục vụ
// nguyên văn — cache theo mtime để không phải đọc+thay thế lại mỗi request khi file không đổi (chi phí
// 1 lần fs.statSync() rẻ hơn nhiều so với đọc+regex lại toàn bộ trang ~8000 dòng mỗi lần).
const INDEX_HTML_PATH = path.join(__dirname, 'public', 'index.html');
const SCRIPT_SRC_RE = /(<script\b[^>]*\bsrc=")\/js\/([\w.-]+)\.js(")/g;
// BUG THẬT đã sửa: 2 thẻ <link rel="stylesheet" href="/tailwind.css"|"/app.css"> KHÔNG hề được gắn
// "?v=..." như mọi <script src="/js/...">/index.html ở trên — nội dung 2 file CSS này ĐỔI mỗi lần deploy
// (sửa giao diện, thêm class Tailwind mới...) nhưng URL luôn CỐ ĐỊNH, nên trình duyệt (và bất kỳ proxy/
// CDN cache trung gian nào) có thể tiếp tục phục vụ bản CSS CŨ vô thời hạn sau khi deploy bản mới — trong
// khi HTML/JS đã cập nhật đúng. Hậu quả thực tế: người dùng thấy JS/HTML mới (VD widget "sdd*" tìm-kiếm-
// gõ-chọn đã có) nhưng CSS cũ (VD .sdd-dropdown thiếu max-height/overflow-y, dropdown dài tràn cả trang).
// Gắn "?v=<version>" giống hệt <script src="/js/...">.
const CSS_HREF_RE = /(<link\b[^>]*\bhref=")\/(tailwind|app)\.css(")/g;
let _indexHtmlCache = null; // { mtimeMs, html }

function renderIndexHtml() {
  const stat = fs.statSync(INDEX_HTML_PATH);
  if (!_indexHtmlCache || _indexHtmlCache.mtimeMs !== stat.mtimeMs) {
    const raw = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
    let versioned = raw.replace(SCRIPT_SRC_RE, (full, pre, name, post) => `${pre}/js/${name}.js?v=${encodeURIComponent(APP_VERSION)}${post}`);
    versioned = versioned.replace(CSS_HREF_RE, (full, pre, name, post) => `${pre}/${name}.css?v=${encodeURIComponent(APP_VERSION)}${post}`);
    // Gắn version ra trang TRƯỚC thẻ <script src="/js/core.js..."> đầu tiên — core.js đọc lại đúng giá
    // trị này để gắn "?v=..." cho các file lazy-load nạp sau, không hardcode version client-side (khớp
    // đúng bản server đang chạy tại thời điểm request, kể cả khi deploy version mới mà chưa reload lại
    // toàn trang).
    // BUG THẬT đã vá (v23.7, phát hiện qua ảnh chụp Console F12 người dùng gửi trên server có bật CSP
    // thật): TRƯỚC ĐÂY gắn qua <script>window.__ASSET_VERSION__=...</script> — 1 script NỘI TUYẾN, bị
    // scriptSrc của CSP (lib/securityHeaders.js, không có 'unsafe-inline') CHẶN ÂM THẦM, khiến
    // window.__ASSET_VERSION__ luôn undefined trên MỌI server có bật CSP thật. Hậu quả nghiêm trọng: TẤT
    // CẢ các module nạp lười (loadModuleGroup(), gần như toàn bộ app trừ core*.js) mất hẳn cache-busting
    // "?v=..." — trong khi /js/* lại phục vụ với Cache-Control max-age=1 năm + immutable (JS_STATIC_OPTS
    // ở trên) — trình duyệt có thể GIỮ NGUYÊN bản JS cache TỪ CẢ NĂM TRƯỚC cho mọi module, không bao giờ
    // tự kiểm tra lại, kể cả sau khi deploy bản mới + người dùng tải lại trang nhiều lần. Đổi sang
    // <meta name="app-version" content="..."> — chỉ là DỮ LIỆU được trình duyệt PHÂN TÍCH cú pháp HTML
    // (không phải script được THỰC THI) nên hoàn toàn không bị scriptSrc chi phối, core.js đọc lại qua
    // document.querySelector() (xem đầu public/js/core.js).
    const versionMeta = `<meta name="app-version" content="${String(APP_VERSION).replace(/"/g, '&quot;')}">\n`;
    versioned = versioned.replace(/<script\b[^>]*\bsrc="\/js\/core\.js/, (m) => versionMeta + m);
    _indexHtmlCache = { mtimeMs: stat.mtimeMs, html: versioned };
  }
  return _indexHtmlCache.html;
}

function sendIndexHtml(req, res) {
  // "no-cache" (trước đây) vẫn CHO PHÉP trình duyệt lưu bản cache, chỉ bắt buộc "hỏi lại server trước
  // khi dùng" — bước hỏi-lại đó phụ thuộc ETag/If-None-Match, có thể bị bỏ qua bởi 1 lớp trung gian nào
  // đó (app PWA "Cài vào màn hình" ưu tiên mở thẳng bản cache thay vì luôn ra mạng, hoặc 1 proxy tự ý
  // xử lý khác). "no-store" mạnh hơn — cấm lưu cache hoàn toàn, không phụ thuộc lớp nào phía dưới có
  // tuân thủ đúng cơ chế revalidate hay không. Phản hồi người dùng (server thật ở v15.1 vẫn còn dính
  // cache dù trình duyệt bình thường, chỉ hết khi vào ẩn danh) — file này nhỏ (~vài trăm KB), chi phí
  // luôn tải mới không đáng kể so với rủi ro kẹt code cũ vĩnh viễn. Xem thêm checkForAppUpdate()
  // (public/js/core.js) — lớp phát hiện ĐỘC LẬP thứ 2, không phụ thuộc header này có hoạt động đúng hay
  // không.
  res.set('Cache-Control', 'no-store');
  res.type('html').send(renderIndexHtml());
}

// Chặn /index.html tải thẳng qua express.static bên dưới theo đúng tên file (index:false chỉ tắt việc
// tự phục vụ index.html làm "trang mặc định" của thư mục "/", KHÔNG chặn request gõ thẳng path
// "/index.html" — nếu không có route riêng này thì request đó vẫn lọt qua express.static và trả về
// bản GỐC chưa gắn version, vô hiệu hoá toàn bộ cơ chế cache-busting ở trên).
app.get('/ung-tuyen/:slug', require('./lib/recruitPage')); // trang ứng tuyển công khai (v33.52)
app.get('/index.html', sendIndexHtml);

// Phục vụ frontend tĩnh (file index.html đã chuyển đổi sang gọi API thay vì localStorage). index:false
// để express.static không tự trả index.html nguyên văn (chưa gắn version) khi gặp "/" — nhường việc đó
// cho catch-all bên dưới gọi sendIndexHtml().
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.get('*', sendIndexHtml);

// Middleware lỗi Express (4 tham số — Express NHẬN DIỆN bằng đúng số tham số này, PHẢI đặt SAU CÙNG,
// sau mọi route/middleware khác) — lưới an toàn cuối cùng cho route nào LỠ QUÊN try/catch riêng, trả về
// lỗi ném ra (throw đồng bộ, hoặc next(err) từ middleware khác) thay vì rơi vào trang lỗi mặc định của
// Express (không ghi log gì cả) như trước đây. sendServerError() tự console.error() (đã bọc ghi vào
// dbo.ErrorLogs ở đầu file) + ẩn chi tiết khi NODE_ENV=production, đúng khuôn mọi lỗi 500 khác trong hệ
// thống — không cần đường xử lý riêng.
app.use((err, req, res, next) => {
  const { sendServerError } = require('./lib/errorResponse');
  sendServerError(res, 500, err, `${req.method} ${req.originalUrl} (chưa route nào tự bắt lỗi)`);
});

async function start() {
  try {
    console.log('⏳ Đang kết nối SQL Server...');
    await getPool();
    console.log('⏳ Đang kiểm tra / khởi tạo dữ liệu mặc định...');
    await seedDefaults();

    // Nạp lại danh sách CA tin cậy (gọi RA NGOÀI, xem trustedCaManager.js) lúc khởi động — dựng lại
    // file bundle cho NODE_EXTRA_CA_CERTS (phòng trường hợp file bị mất giữa 2 lần khởi động, VD clone
    // code mới) + thử áp dụng ngay cho tiến trình này nếu Node hỗ trợ (best-effort, không bắt buộc).
    try {
      trustedCaManager.syncOnStartup();
    } catch (err) {
      console.error('⚠️ Không nạp lại được danh sách CA tin cậy lúc khởi động (bỏ qua, không ảnh hưởng HTTP/HTTPS):', err.message);
    }

    app.listen(PORT, () => {
      console.log(`✅ VPDT server đang chạy tại http://localhost:${PORT}`);
    });

    // HTTPS server TUỲ CHỌN — THÊM VÀO (không thay) HTTP listener ở trên, chỉ khởi động khi admin đã
    // tải chứng chỉ hợp lệ qua Hệ Thống > Quản Trị > Chứng Chỉ TLS (routes/adminTlsCert.js) VÀ đặt biến
    // môi trường HTTPS_PORT (xem .env.example) — dành cho track triển khai PM2-only muốn tự phục vụ
    // HTTPS không cần Nginx (xem deploy/Huong-dan-trien-khai-PM2.md mục HTTPS tự phục vụ). Mô hình "áp
    // dụng bằng restart thủ công": route upload CHỈ ghi file, chứng chỉ mới chỉ có hiệu lực sau lần
    // restart kế tiếp (đúng chỗ đọc file này). Lỗi chứng chỉ (hỏng/lệch key) CHỈ log, KHÔNG được làm
    // crash app — HTTP ở trên vẫn phải chạy được dù HTTPS cấu hình sai.
    const httpsPort = process.env.HTTPS_PORT ? parseInt(process.env.HTTPS_PORT, 10) : null;
    if (httpsPort) {
      try {
        const credentials = tlsCertManager.loadHttpsCredentials();
        if (credentials) {
          https.createServer(credentials, app).listen(httpsPort, () => {
            tlsCertManager.setHttpsStatus(true, httpsPort);
            console.log(`✅ VPDT server đang chạy HTTPS tại https://localhost:${httpsPort}`);
          });
        } else {
          console.log(`ℹ️ HTTPS_PORT=${httpsPort} đã đặt nhưng chưa có chứng chỉ TLS nào — bỏ qua HTTPS, chỉ chạy HTTP. Tải chứng chỉ qua Hệ Thống > Quản Trị > Chứng Chỉ TLS rồi "pm2 restart" để áp dụng.`);
        }
      } catch (err) {
        console.error('⛔ Không khởi động được HTTPS server (chứng chỉ lỗi/lệch key?), chỉ chạy HTTP:', err.message);
      }
    }

    // Nhắc hết hạn hợp đồng: kiểm tra ngay lúc khởi động, sau đó lặp lại mỗi 24h.
    // Không phụ thuộc việc có ai mở trình duyệt hay không.
    // CHỈ chạy ở 1 tiến trình khi deploy nhiều tiến trình (PM2 cluster mode, xem
    // ecosystem.config.js/HUONG_DAN_DEPLOY_UBUNTU.md mục 9a) — PM2 gán NODE_APP_INSTANCE=0,1,2...
    // cho từng tiến trình trong cluster; không đặt biến này khi chạy 1 tiến trình (fork mode, mặc
    // định trước đây) nên vẫn chạy như cũ. Không chặn ở đây thì mỗi tiến trình đều tự lặp lại job này,
    // gửi trùng email nhắc hạn N lần (N = số tiến trình).
    // isSchedulerInstance giờ import từ lib/clusterInstance.js (12/2026, LẦN 8 — hàng đợi "Thêm Giá Mới"
    // hàng loạt cũng cần đúng kiểm tra này ở routes/dsmartWholesalePrice.js, tách ra dùng CHUNG để không
    // lệch logic giữa 2 nơi theo thời gian) — hành vi giữ NGUYÊN 100%, chỉ đổi nơi định nghĩa.
    if (isSchedulerInstance) {
      // Di trú quyền Xem cũ submissionView/contractView/carView/officeView -> deptViewScopeConfig.
      // extraViewers: CHẠY Ở ĐÂY (server, lúc khởi động) — KHÔNG lặp lại định kỳ như các job nhắc hạn
      // khác (migration tự idempotent, chạy 1 lần/lần khởi động là đủ, dữ liệu users/perms hiếm khi đổi
      // liên tục giữa các lần khởi động) — xem chú thích đầy đủ ở jobs/legacyViewScopeMigration.js.
      migrateLegacyViewScopeViewers();
      // Di trú Ngưỡng Tồn Kiểm Soát Hàng Hóa sang model mới (maHang/maVach/category + Tầng 4 theo tài
      // khoản) — CHẠY Ở ĐÂY cùng lý do di trú quyền Xem cũ ở trên (idempotent, 1 lần/lần khởi động là
      // đủ) — xem jobs/legacyShelfStockThresholdMigration.js.
      migrateLegacyShelfStockThresholds();
      checkContractExpiryReminders();
      setInterval(checkContractExpiryReminders, 24 * 60 * 60 * 1000);
      // Quá Hạn Xử Lý (11/2026) — đếm số ngày ĐÃ CHỜ tại 1 bước phê duyệt (khác hẳn các job nhắc hạn
      // trên, vốn đếm ngày CÒN LẠI tới 1 mốc cố định) — xem jobs/approvalOverdueReminder.js. Mặc định
      // TẮT (emailConfig.submissionOverdueDays/contractOverdueDays rỗng) cho tới khi admin cấu hình.
      checkApprovalOverdueReminders();
      setInterval(checkApprovalOverdueReminders, 24 * 60 * 60 * 1000);
      checkLicenseExpiryReminders();
      setInterval(checkLicenseExpiryReminders, 24 * 60 * 60 * 1000);
      checkItServiceRenewalReminders();
      setInterval(checkItServiceRenewalReminders, 24 * 60 * 60 * 1000);
      checkHrTaskOverdueReminders();
      setInterval(checkHrTaskOverdueReminders, 24 * 60 * 60 * 1000);
      // "📊 Báo Cáo Ngưỡng Tồn" (Kiểm Soát Hàng Hóa, THIẾT KẾ LẠI LẦN 2, 11/2026, VÁ LẦN 3 sau rà soát
      // chéo độc lập) — KHÁC HẲN 9 job nhắc hạn phía trên/dưới (những job đó CỐ Ý giữ nguyên "mỗi 24h kể
      // từ lúc khởi động", không đổi, theo đúng yêu cầu người dùng "chỉ áp dụng cho ngưỡng tồn thôi, còn
      // cái kia là email báo tự động theo action thì thôi"): job này là 1 BÁO CÁO TỔNG HỢP gửi theo LỊCH
      // ADMIN TỰ CẤU HÌNH (Hàng ngày/Hàng tuần/Hàng tháng + giờ — DB.shelfThresholdDigestSchedule,
      // #adminSubShelfDigest). GỌI NGAY LÚC KHỞI ĐỘNG (khác bản trước — rà soát chéo phát hiện: KHÔNG gọi
      // ngay + tick mỗi giờ đếm từ lúc boot có thể BỎ LỠ CẢ KỲ nếu server restart đúng lúc gần giờ cấu
      // hình, VD boot 06:40 -> tick kế tiếp 07:40, nhưng pm2 restart lúc 07:20 dời tick sang 08:20, giờ 7
      // không bao giờ được kiểm -> kỳ WEEKLY/MONTHLY đó mất hẳn, không ai gửi) — gọi ngay lúc khởi động an
      // toàn vì shouldSendDigestNow() giờ là so sánh "ĐÃ QUA thời điểm cấu hình của kỳ hiện tại CHƯA" (>=,
      // không còn so khớp CHÍNH XÁC giờ/ngày nữa) kết hợp periodKey chống gửi trùng — nên dù gọi ngay lúc
      // khởi động hay tick trễ bao lâu, hàm tự "bắt kịp" đúng 1 lần/kỳ, không gửi thiếu cũng không gửi
      // trùng. Vẫn giữ tick MỖI GIỜ làm nhịp kiểm tra ổn định sau đó. Xem đầy đủ lý do thiết kế ở đầu file
      // jobs/shelfStockThresholdAlert.js.
      backfillUniformSlipCodes(); // điền mã cho phiếu đồng phục cũ, chỉ chạy lúc khởi động
      checkShelfStockThresholdAlerts();
      setInterval(checkShelfStockThresholdAlerts, 60 * 60 * 1000);
      // "📊 Báo Cáo Đối Chiếu" (Kiểm Soát Hàng Hóa, 11/2026, theo yêu cầu người dùng "đối chiếu cũng sẽ
      // đặt lịch gửi email") — CÙNG mô hình tick mỗi giờ + gọi ngay lúc khởi động như Ngưỡng Tồn ngay
      // trên (tự "bắt kịp" đúng kỳ dù tick trễ/server restart, xem shouldSendDigestNow() tái dùng từ
      // jobs/shelfStockThresholdAlert.js), nhưng lịch gửi RIÊNG (DB.shelfReconDigestSchedule, độc lập
      // lastSentPeriodKey) — xem jobs/shelfStockReconDigestAlert.js.
      checkShelfStockReconDigestAlerts();
      setInterval(checkShelfStockReconDigestAlerts, 60 * 60 * 1000);
      // Đối Chiếu Tồn Kho Hệ Thống (API BRGMART, tài liệu v1.1 10/2026) — tick cố định mỗi 5 phút, nhưng
      // syncSystemInventory() (force=false) tự quyết định có thực sự cần gọi hệ thống ngoài ở tick đó
      // không (so lastSyncAt với inventoryApiConfig.syncIntervalMinutes admin đã cấu hình qua UI — ĐÃ
      // CHUYỂN từ chu kỳ CỐ ĐỊNH 20 phút hardcode, 11/2026, theo yêu cầu người dùng "api đối tác báo đồng
      // bộ 2 phút 1 lần là quá nhiều, muốn control như đồng bộ đơn hàng dsmart" — cùng khuôn dsmart16 ở
      // dưới) — không đợi khởi động lại server để áp dụng thay đổi chu kỳ. Tự vô hiệu hoá có log rõ ràng
      // nếu thiếu cấu hình (UI lẫn .env) — xem jobs/inventorySync.js.
      syncSystemInventory();
      setInterval(() => { syncSystemInventory(); }, 5 * 60 * 1000);
      // Bảng giá: chạy tiếp lượt đồng bộ dở dang sau khi khởi động lại — xem jobs/priceSync.js.
      resumePriceSyncs();
      setInterval(resumePriceSyncs, 5 * 60 * 1000);
      // "Số Lượng Bán Hôm Nay" (API BRGMART, cùng cổng/API Key với Tồn Kho ở trên, tài liệu 12/2026) —
      // tick cố định mỗi 5 phút, syncTodaySalesQuantity() (force=false) tự quyết định có thực sự cần gọi
      // không (chu kỳ CỐ ĐỊNH 30 phút, KHÔNG có màn cấu hình riêng — xem jobs/salesQuantitySync.js).
      //
      // runShelfAutoSoldOut() (12/2026, theo yêu cầu người dùng: "để đảm bảo người ta phải chọn ghi nhận
      // liên tục... Tự động coi như đã bán hết") — CHẠY NGAY SAU mỗi lượt syncTodaySalesQuantity() THẬT
      // SỰ thành công, kể cả lượt do màn hình của người dùng gọi (runShelfAutoSoldOutIfNewSales() so giờ lượt mới nhất),
      // dùng ĐÚNG snapshot "Bán Hôm Nay" vừa ghi — xem chú thích đầy đủ tại jobs/shelfAutoSoldOut.js. CHỈ
      // chạy ở isSchedulerInstance (tick này đã nằm trong khối if đó) — route fire-and-forget ở
      // routes/shelfStock.js cũng gọi syncTodaySalesQuantity({force:false}) nhưng KHÔNG gọi
      // runShelfAutoSoldOut() theo sau (xem route đó) — tránh nhiều tiến trình PM2 cluster cùng tự động
      // ghi dữ liệu, giữ đúng nguyên tắc "1 writer duy nhất" đã áp dụng cho mọi job nền khác ở đây.
      syncTodaySalesQuantity().then(() => runShelfAutoSoldOutIfNewSales()).catch(err => console.error('⛔ shelfAutoSoldOut (lượt khởi động) lỗi:', err.message));
      setInterval(() => {
        syncTodaySalesQuantity().then(() => runShelfAutoSoldOutIfNewSales()).catch(err => console.error('⛔ shelfAutoSoldOut (tick) lỗi:', err.message));
      }, 5 * 60 * 1000);
      // Máy chấm công: 10 phút/lần, tự bỏ qua nếu chưa bật ở Công & Phép — xem jobs/attendanceClockSync.js.
      // Lấy xong thì nhắc giải trình (mỗi ngày một lần từ 08:00) — xem jobs/attendanceExplainReminder.js.
      setInterval(() => { runAttendanceSync().then(() => runExplainReminder().catch(err => console.error('⛔ attendanceExplainReminder lỗi:', err.message))).then(() => archiveOldPunches()).catch(err => console.error('⛔ attendanceClockSync lỗi:', err.message)); }, 10 * 60 * 1000);
      // Trường hợp được đi muộn, về sớm sắp hết hạn: báo Nhân Sự trước 7 ngày — xem jobs/flexHoursReminder.js.
      setInterval(() => { runFlexReminder().catch(err => console.error('⛔ flexHoursReminder lỗi:', err.message)); }, 10 * 60 * 1000);
      // Số bán từng ngày đã qua: lấy bù 30 ngày lần đầu, sau đó mỗi ngày 1 lượt — xem jobs/salesQuantityDailySync.js.
      setInterval(() => { syncDailySalesHistory().catch(err => console.error('⛔ salesQuantityDailySync lỗi:', err.message)); }, 5 * 60 * 1000);
      // "🔁 Tự động xoá khi hết hạn" (Hỗ Trợ IT > Cài Đặt Giá Bán Buôn, 12/2026) — 10 phút/lần đủ sát giờ
      // đã đặt (vd 23:00) mà không cần job theo phút; tự tắt hẳn nếu chưa bật autoDeleteEnabled (xem
      // jobs/dsmartAutoDeleteExpiredPrices.js).
      runDsmartAutoDeleteIfNeeded().catch(err => console.error('⛔ dsmartAutoDeleteExpiredPrices lỗi:', err.message));
      setInterval(() => { runDsmartAutoDeleteIfNeeded().catch(err => console.error('⛔ dsmartAutoDeleteExpiredPrices lỗi:', err.message)); }, 10 * 60 * 1000);
      // "📅 Lên Lịch Áp Giá" (Hỗ Trợ IT > Cài Đặt Giá Bán Buôn, 12/2026) — 10 phút/lần, cùng cadence job
      // xoá ở trên (xem jobs/dsmartAutoApplyScheduledPrices.js). Không có công tắc bật/tắt module-wide —
      // luôn chạy, chỉ xử lý nếu có dòng SCHEDULED nào đến hạn.
      runDsmartAutoApplyScheduledPrices().catch(err => console.error('⛔ dsmartAutoApplyScheduledPrices lỗi:', err.message));
      setInterval(() => { runDsmartAutoApplyScheduledPrices().catch(err => console.error('⛔ dsmartAutoApplyScheduledPrices lỗi:', err.message)); }, 10 * 60 * 1000);
      // Hàng đợi tự động thử lại fan-out xuống siêu thị lỗi mạng (12/2026, theo yêu cầu người dùng: "có
      // bao giờ là bạn sẽ xử lý khi nó có kết nối trở lại") — cùng cadence 2 job ở trên (xem jobs/
      // dsmartRetryStoreFanOutQueue.js).
      runDsmartRetryStoreFanOutQueue().catch(err => console.error('⛔ dsmartRetryStoreFanOutQueue lỗi:', err.message));
      setInterval(() => { runDsmartRetryStoreFanOutQueue().catch(err => console.error('⛔ dsmartRetryStoreFanOutQueue lỗi:', err.message)); }, 10 * 60 * 1000);
      // Hàng đợi "Thêm Giá Mới" hàng loạt (12/2026, LẦN 8 — xem chú thích đầy đủ tại
      // routes/dsmartWholesalePrice.js::runApplyQueueDrainLoop()/sql/schema.sql ngay trên CREATE TABLE
      // dbo.DsmartPriceApplyJobs). resumeApplyQueueOnStartup() phục hồi job dở dang từ trước khi restart.
      //
      // setInterval NGẮN (5 giây, LỖI THẬT phát hiện lúc review độc lập — KHÁC các job khác ở trên dùng
      // 10 PHÚT/lần): PM2 chạy cluster NHIỀU tiến trình, route POST /apply-jobs (routes/
      // dsmartWholesalePrice.js) có thể được BẤT KỲ tiến trình nào xử lý (PM2 tự cân bằng tải request) —
      // nếu để request đó TỰ đánh thức vòng lặp rút hàng đợi ngay tại ĐÚNG tiến trình vừa nhận request,
      // NHIỀU tiến trình có thể mỗi tiến trình tự chạy 1 bản vòng lặp riêng cùng lúc, tổng số dòng xử lý
      // ĐỒNG THỜI trên TOÀN HỆ THỐNG (DSmart16) vượt xa APPLY_ROW_CONCURRENCY đã chứng minh an toàn (VD 4
      // tiến trình × 5 = 20 — ĐÚNG mức từng gây sự cố production thật, xem mục "6am"/"6ap"
      // Huong-dan-nghiep-vu.md). Vá: runApplyQueueDrainLoop() (xem lib/clusterInstance.js) CHỈ thực sự
      // chạy trên ĐÚNG isSchedulerInstance — route POST /apply-jobs vẫn gọi nó ngay (fire-and-forget, "best
      // effort" — chạy NGAY nếu may mắn đúng tiến trình này xử lý request), còn setInterval 5 giây Ở ĐÂY
      // (CHỈ chạy trên isSchedulerInstance) là lưới AN TOÀN đảm bảo job mới tạo ở BẤT KỲ tiến trình nào
      // cũng được rút trong tối đa ~5 giây, không phụ thuộc may rủi tiến trình nào nhận request ban đầu.
      dsmartWholesalePriceRoutes.resumeApplyQueueOnStartup().catch(err => console.error('⛔ resumeApplyQueueOnStartup lỗi:', err.message));
      setInterval(() => { dsmartWholesalePriceRoutes.runApplyQueueDrainLoop().catch(err => console.error('⛔ dsmart apply-jobs drain loop (interval) lỗi:', err.message)); }, 5000);
      checkLaborContractExpiryReminders();
      setInterval(checkLaborContractExpiryReminders, 24 * 60 * 60 * 1000);
      // Tự tạo quỹ Phép Năm cho năm hiện tại (vá lỗ hổng thật — trước đây chỉ tạo đúng 1 lần lúc
      // Onboarding hoàn tất, không có gì tự tạo lại cho năm sau) — xem jobs/leaveBalanceYearRollover.js.
      ensureLeaveBalancesForCurrentYear();
      setInterval(ensureLeaveBalancesForCurrentYear, 24 * 60 * 60 * 1000);
      setInterval(retryLeaveEffects, 10 * 60 * 1000);
      setInterval(require('./lib/workIdentity').retryMoves, 10 * 60 * 1000); // dữ liệu mã tạm chưa chuyển xong sang mã thật
      // Ca ngày lễ ở siêu thị vào danh sách Chốt Làm Thêm; phụ lục đổi lương tới tháng hiệu lực (v33.16).
      addHolidayShifts(); setInterval(addHolidayShifts, 30 * 60 * 1000);
      runSalaryChanges(); setInterval(runSalaryChanges, 60 * 60 * 1000);
      // Trả hồ sơ về "Đang làm việc" khi hết hạn "Đến ngày" của 1 đợt Thai Sản/Nghỉ Ốm Dài Ngày/Không
      // Lương do HỆ THỐNG TỰ ĐỘNG đặt (vá lỗ hổng thật 11/2026 — Báo Cáo Định Biên không đếm được những
      // hồ sơ này vì status/currentWorkStatusDetail trước đây hoàn toàn độc lập) — xem jobs/workStatusAutoRevert.js.
      checkWorkStatusAutoRevert();
      setInterval(checkWorkStatusAutoRevert, 24 * 60 * 60 * 1000);
      // Nhắc hạn Báo Cáo Định Kỳ cho phòng ban CHƯA nộp (vá lỗ hổng thật — tài liệu Nghiệp Vụ tuyên bố có
      // tính năng này nhưng chưa từng được cài đặt) — xem jobs/reportPeriodDeadlineReminder.js.
      checkReportPeriodDeadlineReminders();
      setInterval(checkReportPeriodDeadlineReminders, 24 * 60 * 60 * 1000);
      // Nhắc hạn từng ĐỢT thanh toán đã duyệt (status APPROVED, "đang chờ thanh toán") sắp/đã quá hạn
      // (vá lỗ hổng thật — trước đây chỉ có badge cảnh báo trên giao diện, không job nào chủ động nhắc)
      // — xem jobs/paymentDeadlineReminder.js.
      checkPaymentDeadlineReminders();
      setInterval(checkPaymentDeadlineReminders, 24 * 60 * 60 * 1000);
      // Nhắc hạn leo thang phê duyệt IT Hỗ Trợ + yêu cầu bổ sung/từ chối khẩn cấp Phê Duyệt Giá treo quá
      // lâu chưa ai xử lý (vá lỗ hổng thật — trước đây chỉ có badge chờ trên giao diện, không job nào
      // chủ động nhắc) — xem jobs/itApprovalDeadlineReminder.js.
      checkItApprovalDeadlineReminders();
      setInterval(checkItApprovalDeadlineReminders, 24 * 60 * 60 * 1000);
      // Giám sát ổ đĩa: chạy dày hơn 3 job nhắc hạn ở trên (mỗi giờ thay vì mỗi 24h) vì dung lượng đĩa
      // có thể tăng nhanh bất thường (VD bị lạm dụng tải file dồn dập) — bản thân job có cơ chế
      // cooldown riêng (24h) để không dội email liên tục, xem jobs/diskSpaceMonitor.js.
      checkDiskSpace();
      setInterval(checkDiskSpace, 60 * 60 * 1000);
      // "🔍 Audit Quy Trình: Lỗ Hổng Phê Duyệt" (11/2026) — quét 1 lần/24h (quy trình hiếm khi đổi trong
      // ngày, khác ổ đĩa có thể đầy nhanh), chỉ gửi email khi DANH SÁCH lỗ hổng thực sự thay đổi (xem
      // chú thích đầy đủ ở jobs/workflowApproverGapAudit.js) — LUÔN cập nhật cache tóm tắt cho Dashboard/
      // màn Audit dù có gửi email hay không.
      checkWorkflowApproverGaps();
      setInterval(checkWorkflowApproverGaps, 24 * 60 * 60 * 1000);
      // Người duyệt công phép, làm thêm, KPI vừa nghỉ hoặc bị khoá tài khoản: báo quản trị viên trong ứng dụng (v33.19).
      checkFlowApproverGone(); setInterval(checkFlowApproverGone, 10 * 60 * 1000);
      runProfileAutoLink(); setInterval(() => runProfileAutoLink(), 30 * 60 * 1000); // mỗi ngày một lượt (v33.98)
      // Email lịch họp, lịch xe cho người đặt và người tham gia (v33.31): mỗi phút, xem jobs/eventInviteMail.js.
      runEventInviteMail(); setInterval(runEventInviteMail, 60 * 1000);
      runEmploymentEnd(); setInterval(runEmploymentEnd, 10 * 60 * 1000);
      // Nhắc Tuyển dụng yêu cầu xoá hồ sơ ứng viên sắp đến hạn (v33.52): chỉ nhắc, không tự xoá.
      const remindRecruit = () => require('./jobs/recruitRequestReminder').runRecruitRequestReminder().catch(err => console.error('⛔ recruitRequestReminder lỗi:', err.message));
      remindRecruit(); setInterval(remindRecruit, 60 * 60 * 1000);
      // Nhắc bài VSATTP để nháp quá lâu (v33.36): xét mỗi giờ, mỗi ngày gửi một lượt từ 08:00.
      const remindDrafts = () => runChecklistDraftReminder().catch(err => console.error('⛔ checklistDraftReminder lỗi:', err.message));
      remindDrafts(); setInterval(remindDrafts, 60 * 60 * 1000);
      const remindDeadlines = () => runChecklistDeadlineReminder().catch(err => console.error('⛔ checklistDeadlineReminder lỗi:', err.message));
      remindDeadlines(); setInterval(remindDeadlines, 60 * 60 * 1000);
      const remindTasks = () => runTaskDeadlineReminder().catch(err => console.error('⛔ taskDeadlineReminder lỗi:', err.message)); // v33.45
      remindTasks(); setInterval(remindTasks, 60 * 60 * 1000);
      // "🔍 Audit Người Dùng"/"🔍 Audit Hệ Thống" (11/2026, mở rộng từ Audit Quy Trình) — CÙNG khuôn
      // quét 1 lần/24h, chỉ gửi email khi chữ ký phát hiện đổi.
      checkUserAccountGaps();
      setInterval(checkUserAccountGaps, 24 * 60 * 60 * 1000);
      checkSystemHealthGaps();
      setInterval(checkSystemHealthGaps, 24 * 60 * 60 * 1000);
      // "🔍 Audit Nhân Sự" (11/2026) — KHÁC 3 audit trên (sống ở module Nhân Sự, không phải Hệ Thống >
      // Quản Trị, xem routes/hrProfileAudit.js) nhưng CÙNG khuôn quét 1 lần/24h.
      checkHrProfileGaps();
      setInterval(checkHrProfileGaps, 24 * 60 * 60 * 1000);
      // Dọn file mồ côi trong uploads/ (đã tải lên nhưng không hồ sơ nào tham chiếu, VD bỏ dở form sau
      // khi tải file) — chạy mỗi 6h, đủ thưa để không tốn tài nguyên quét toàn bộ thư mục liên tục, đủ
      // dày để không tích tụ quá nhiều trước khi được dọn (job tự có graceHours=48h bảo vệ file đang dở
      // dang, xem jobs/orphanedUploadsCleanup.js).
      setInterval(cleanupOrphanedUploads, 6 * 60 * 60 * 1000);
      // Đồng bộ Đơn Hàng ra dsmart16: tick cố định mỗi 5 phút, nhưng syncOperationOrdersToDsmart16()
      // (force=false) tự quyết định có thực sự cần gọi hệ thống ngoài ở tick đó không (so lastSyncAt với
      // operationOrderApiConfig.syncIntervalMinutes admin đã cấu hình) — không đợi khởi động lại server
      // để áp dụng thay đổi chu kỳ, và tick 5 phút đủ mịn cho mọi giá trị chu kỳ hợp lý (phút → giờ).
      setInterval(() => { syncOperationOrdersToDsmart16(); }, 5 * 60 * 1000);
    }
  } catch (err) {
    console.error('⛔ Không thể khởi động server:', err.message);
    process.exit(1);
  }
}

start();
