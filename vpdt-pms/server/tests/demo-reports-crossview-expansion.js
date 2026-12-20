// tests/demo-reports-crossview-expansion.js — DEMO trực quan (chụp ảnh) cho tính năng mở rộng "Xem
// Toàn Bộ Tab Báo Cáo" (reportViewAll) ra 24 báo cáo, loại trừ TOÀN BỘ Nhân Sự (12/2026, v32.46) —
// KHÔNG phải test tự động, chỉ dựng UI thật bằng mock harness để chụp ảnh gửi người dùng xem.
//
// Chạy: node server/tests/demo-reports-crossview-expansion.js
'use strict';
const path = require('path');

async function main() {
  const { startStaticServer, createMockState, launchPage } = require('./testHarness');
  const PORT = 8999;

  // VIEWER: CHỈ có reportViewAll + canViewReports (đủ để MỞ ĐƯỢC tab Báo Cáo) — KHÔNG có BẤT KỲ quyền
  // module nào khác (không contractManage, không carRegCreate, không moduleAccess gì đặc biệt) — đúng
  // kịch bản người dùng mô tả: "được cấp quyền xem toàn bộ module báo cáo... không cần truy cập vào
  // từng module".
  const VIEWER = {
    username: 'bc.tonghop', name: 'Nguyễn Văn Tổng Hợp', dept: 'Phòng Kế Toán', posType: 'HO',
    perms: {
      canViewReports: true, reportViewAll: true,
      // Công ty này ĐÃ TẮT hẳn các module dưới đây cho viewer (mô phỏng đúng thực tế: viewer KHÔNG
      // thuộc phòng Hành chính/Nhân sự nào) — minh hoạ RÕ sự khác biệt: reportViewAll BỎ QUA được các
      // module thường (contract/car), nhưng KHÔNG bỏ qua được nhóm Nhân Sự (training*/recruitment*/
      // careerPath*/onboarding*/hr/hrLifecycle/leaveRequest/shiftSwapRequest) — nếu để mặc định "chưa
      // cấu hình" (mở sẵn cho mọi người, đúng hành vi gốc của hasModuleAccess()), ảnh demo sẽ KHÔNG thấy
      // được sự khác biệt vì mọi thứ đều hiện sẵn dù có reportViewAll hay không.
      moduleAccess: {
        contract: false, car: false,
        trainingClasses: false, trainingRegistrations: false, trainingTests: false,
        trainingTestSubmissions: false, trainingCourses: false, trainingPlans: false,
        recruitmentJobs: false, recruitmentReferrals: false,
        careerPaths: false, careerPathConfirmations: false, onboardingPaths: false, onboardingProgress: false,
        hr: false, hrLifecycle: false, leaveRequest: false, shiftSwapRequest: false
      }
    },
    active: true, totpEnabled: true
  };
  const state = createMockState({
    depts: ['Phòng Kế Toán', 'Phòng CNTT', 'Siêu Thị Quận 1'],
    users: [VIEWER],
    // Hợp đồng/Đăng Ký Xe của 2 PHÒNG BAN KHÁC VIEWER — chứng minh "xem được TOÀN BỘ, không cần đúng
    // phòng ban/quyền module" (viewer không hề có contractManage/carRegCreate nào).
    contracts: [
      { id: 1, code: 'HD-2026-001', dept: 'Phòng CNTT', creator: 'nv.cntt', partnerName: 'Công ty TNHH ABC', approvalStatus: 'APPROVED', amount: 450000000, createdAt: new Date().toISOString() },
      { id: 2, code: 'HD-2026-002', dept: 'Siêu Thị Quận 1', creator: 'nv.st1', partnerName: 'Công ty CP XYZ', approvalStatus: 'APPROVED', amount: 120000000, createdAt: new Date().toISOString() }
    ],
    carRegs: [
      { id: 1, code: 'XE-2026-010', dept: 'Phòng CNTT', creator: 'nv.cntt', status: 'APPROVED', km: 85, createdAt: new Date().toISOString() }
    ]
  });
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);

  try {
    await page.evaluate(async (u) => { window.__resetCapture && window.__resetCapture(); await proceedAfterAuth(u); }, VIEWER);
    await page.evaluate(() => { switchTab('reports'); });
    await page.waitForTimeout(200);

    // Ảnh 1: thanh nav Báo Cáo đầy đủ — nhóm "👤 Nhân Sự"/"🎓 Đào Tạo"/"📢 Tuyển Dụng"/"🚀 Thăng Tiến &
    // Hội Nhập" PHẢI VẮNG MẶT hoàn toàn (toàn bộ con đều bị loại trừ) dù viewer có reportViewAll, trong
    // khi "🏢 Hành Chính"/"🛠️ Vận Hành"/"🛒 Tổng Hợp"... vẫn hiện đầy đủ.
    const OUT_DIR = '/tmp/claude-0/s/093527147014/scratchpad';
    await page.screenshot({ path: path.join(OUT_DIR, 'demo-reports-nav-hr-excluded.png'), fullPage: true });
    console.log('Đã lưu ảnh 1: ' + path.join(OUT_DIR, 'demo-reports-nav-hr-excluded.png'));

    // Ảnh 2: mở báo cáo "Hợp Đồng" — THẤY đủ cả 2 hợp đồng của Phòng CNTT VÀ Siêu Thị Quận 1 (KHÔNG
    // phải phòng ban của viewer), chứng minh "xem toàn bộ, không cần vào module Hợp Đồng thật".
    await page.click('[data-op="selectReportsNavL1"][data-arg0="contract"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(OUT_DIR, 'demo-reports-contract-crossview.png'), fullPage: true });
    console.log('Đã lưu ảnh 2: ' + path.join(OUT_DIR, 'demo-reports-contract-crossview.png'));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
