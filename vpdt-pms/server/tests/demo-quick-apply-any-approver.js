// server/tests/demo-quick-apply-any-approver.js
//
// DEMO thật (Playwright, chụp ảnh — không phải test tự động), theo yêu cầu người dùng (12/2026): "cho
// tôi cái mục mà giống ở trong chi tiết trong quy trình ấy chọn chỉ cần 1 người phê duyệt để tôi có thể
// áp dụng nhanh ở một bước nào đó nhé... gửi tôi ảnh demo nhé". Chụp ảnh chứng minh:
//   1) Mỗi bước ở "⚡ Áp Dụng Nhanh" giờ có thêm checkbox "⚡ Chỉ cần 1 người duyệt" (cạnh 3 lựa chọn cũ).
//   2) Bật checkbox này cho Bước 2 (VD "Kế toán thẩm định" của ảnh người dùng gửi) rồi Lưu — thẻ cấu hình
//      đã lưu hiện đúng badge "⚡ 1 bước chỉ cần 1 người duyệt".
//   3) Bấm "⚡ Áp Dụng" — dữ liệu thật (CAR + VPP) nhận đúng coApprovalMode.
//
// Dựng lại đúng khuôn tests/test-quick-apply-any-approver.js (hand-seed DB qua finishLogin(), KHÔNG
// dùng testHarness.js createMockState()/launchPage() — "workflows" là field tải LƯỜI theo tab thật ở
// initDatabase(), dùng createMockState() sẽ để trống ô chọn mẫu vì chưa trigger đúng lazy-group).
//
// Chạy: node server/tests/demo-quick-apply-any-approver.js
'use strict';
const path = require('path');
const http = require('http');
const fs = require('fs');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const OUT_DIR = path.join(__dirname, '..', 'demo-screenshots', 'quick-apply-any-approver');
function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'
  }[ext] || 'application/octet-stream';
}
function startStaticServer(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath === '/') urlPath = '/index.html';
      const filePath = path.join(PUBLIC_DIR, urlPath);
      if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found: ' + urlPath); }
        res.writeHead(200, { 'Content-Type': contentType(filePath) });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function shot(page, selector, file, label) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await page.locator(selector).screenshot({ path: path.join(OUT_DIR, file) });
  console.log(`📸 ${label} ->`, file);
}

async function main() {
  const PORT = 8995;
  const server = await startStaticServer(PORT);
  const { chromium } = require('/opt/node22/lib/node_modules/playwright');
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', headless: true });
  const page = await browser.newPage();
  page.on('pageerror', (err) => console.error('PAGE ERROR:', err && err.stack || err));

  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });

  await page.evaluate(() => {
    window.__alerts = [];
    window.alert = (m) => { window.__alerts.push(String(m)); };
    window.confirm = () => true;
    window.prompt = () => '';
    window.fetch = async (url, opts) => {
      const method = ((opts && opts.method) || 'GET').toUpperCase();
      if (method === 'GET') return { ok: true, status: 200, json: async () => ([]) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    Object.assign(DB, {
      depts: ['Phòng Kế Toán', 'Phòng Kinh Doanh'], stores: [], cats: [], deptAbbrs: {}, docCatAbbrs: {}, contractTypeAbbrs: {},
      jobTitles: [], storeJobTitles: [], submissionTypes: [], contractTypes: [], carTypes: [], uniformCatalog: [],
      itTicketCategories: [],
      workflows: [
        { id: 'WF_3STEP', name: 'Đăng Ký Duyệt — Trưởng Phòng / Kế Toán Thẩm Định / Quản Lý VPP', steps: [
          { order: 1, name: 'Trưởng phòng' }, { order: 2, name: 'Kế toán thẩm định' }, { order: 3, name: 'Quản lý VPP' }
        ] }
      ],
      quickApplyConfigs: [],
      deptWorkflows: {},
      docs: [], submissions: [], submissionApprovalGroups: [], submissionTypeDeptWorkflows: {}, submissionDeptWorkflows: {},
      contracts: [], contractApprovalGroups: [], contractApprovalDeptWorkflows: {}, contractManageDeptWorkflows: {},
      meetings: [], meetingMinutes: [], meetingAttendeeTemplates: [],
      carRegs: [], carDeptWorkflows: {},
      officeReqs: [], officeBuyDeptWorkflows: {}, officeFixDeptWorkflows: {},
      tasks: [], internalPosts: [], internalNewsCategories: [], internalShareCategories: [],
      trainingCategories: [], trainingDocuments: [], trainingClasses: [], trainingRegistrations: [],
      careerPaths: [], careerPathConfirmations: [], trainingTests: [], trainingTestSubmissions: [],
      trainingCourses: [], trainingPlans: [], onboardingPaths: [], onboardingProgress: [],
      recruitmentJobs: [], recruitmentReferrals: [], hrFeedback: [], sensitiveKeywords: [],
      paymentRequests: [], paymentDeptWorkflows: {}, formTemplates: {}, permGroups: [],
      vppExcludeGroups: [], vppExcludedJobTitles: [], workflowParticipatingDepts: [], workflowParticipatingPositions: [],
      pwaShortcutModules: [], itPriceMasterLists: [], itPriceDeptWorkflows: {}, itPriceTierWorkflows: {},
      uploadFileTypeConfig: {}, uploadSizeLimitConfig: {}, emailConfig: {}, systemLogs: [], externalApiKeys: [],
      vppRegistrations: [], vppDeptWorkflows: {}, vppPeriods: [], itPriceApprovals: [], itServiceRenewals: [], itSupportTickets: [],
      budgetEntries: [], budgetDeptWorkflows: {}, budgetApprovedDeptWorkflows: {}, budgetTemplates: [], budgetPeriods: [],
      reportPeriods: [], reportEntries: [], licenses: [], licenseTypes: [],
      operationOrders: [], operationOrderStoreTierWorkflows: {}, operationOrderHOTierWorkflows: {},
      operationStoreOpenings: [], operationStoreOpenDeptWorkflows: {},
      operationRepairs: [], operationRepairDeptWorkflows: {},
      operationWorkItems: [], operationExecutionPeriods: [], orgChartManagerOverrides: {},
      users: [], _versions: {}
    });

    const adminUser = {
      id: 1, username: 'admin', name: 'Quản Trị Viên', dept: 'Phòng IT', posType: 'HO', jobTitle: 'Nhân viên',
      email: 'admin@test.local', phone: '0900000000', perms: { admin: true }, groupIds: [], permOverrides: null
    };
    DB.users.push(adminUser);
    finishLogin(adminUser);
  });

  // Điều hướng THẬT vào Hệ Thống > 🔀 Nghiệp Vụ Nâng Cao > ⚡ Áp Dụng Nhanh.
  await page.evaluate(() => document.querySelector('[data-op="switchTab"][data-arg0="system"]')?.click());
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('#btnSystemTab')?.click());
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('button[data-op-seq*="setSystemSubTab(ADVWORKFLOW)"]')?.click());
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('#btnAdvWorkflowSubQuickApply')?.click());
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    openQuickApplyConfigForm();
    document.getElementById('qaTplSelect').value = 'WF_3STEP';
    renderQuickApplyPositionSteps();
  });
  await page.waitForTimeout(150);

  try {
    // ===== Ảnh 1: cả 3 bước đều có checkbox "⚡ Chỉ cần 1 người duyệt" mới =====
    await shot(page, '#qaPositionStepsWrap', '01-checkbox-chi-can-1-nguoi-duyet-moi-buoc.png',
      'Mỗi bước ở Áp Dụng Nhanh có thêm checkbox "⚡ Chỉ cần 1 người duyệt" (cạnh 3 lựa chọn cũ)');

    // ===== Ảnh 2: bật cho Bước 2 (Kế toán thẩm định) + chọn module VPP + CAR, rồi Lưu =====
    await page.evaluate(() => {
      document.getElementById('qaAnyApproverToggle_qa_2').checked = true;
      document.querySelectorAll('.qaModuleCheck').forEach(el => { el.checked = (el.value === 'VPP' || el.value === 'CAR'); });
    });
    await page.waitForTimeout(100);
    await shot(page, '#quickApplyAddForm', '02-bat-checkbox-buoc-2-ke-toan-tham-dinh.png',
      'Bật "⚡ Chỉ cần 1 người duyệt" cho Bước 2 "Kế toán thẩm định", gắn cho module Văn Phòng Phẩm + Đăng Ký Xe');

    await page.evaluate(() => saveQuickApplyConfig({ preventDefault() {} }));
    await page.waitForTimeout(150);
    await shot(page, '#quickApplyConfigList', '03-badge-chi-can-1-nguoi-duyet-sau-khi-luu.png',
      'Thẻ cấu hình đã lưu hiện đúng badge "⚡ 1 bước chỉ cần 1 người duyệt"');

    const cfg = (await page.evaluate(() => DB.quickApplyConfigs))[0];
    console.log(`\n✅ Lưu đúng coApprovalMode: ${JSON.stringify(cfg.coApprovalMode)}`);

    // ===== Áp dụng thật — dữ liệu VPP/CAR nhận đúng coApprovalMode =====
    await page.evaluate((id) => applyQuickApplyConfig(id), cfg.id);
    await page.waitForTimeout(100);
    const after = await page.evaluate(() => ({
      vpp: DB.vppDeptWorkflows['Phòng Kế Toán'],
      car: DB.carDeptWorkflows['Phòng Kinh Doanh']
    }));
    console.log(`\n✅ Sau khi Áp Dụng — VPP Phòng Kế Toán: ${JSON.stringify(after.vpp?.coApprovalMode)}`);
    console.log(`✅ Sau khi Áp Dụng — CAR Phòng Kinh Doanh: ${JSON.stringify(after.car?.coApprovalMode)}`);
    if (after.vpp?.coApprovalMode?.[2] !== 'ANY' || after.car?.coApprovalMode?.[2] !== 'ANY') {
      throw new Error('❌ Áp dụng KHÔNG đúng — coApprovalMode[2] phải là "ANY" cho cả VPP lẫn CAR.');
    }
    console.log('\n✅ DEMO THÀNH CÔNG: checkbox "⚡ Chỉ cần 1 người duyệt" đã hoạt động đúng ở Áp Dụng Nhanh — cấu hình lưu đúng, áp dụng đúng xuống dữ liệu thật của cả 2 module đã chọn.');
    console.log('\n🖼️  Ảnh demo đã lưu tại:', OUT_DIR);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error('💥 Demo lỗi:', e); process.exitCode = 1; });
