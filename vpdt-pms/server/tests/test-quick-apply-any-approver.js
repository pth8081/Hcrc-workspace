// server/tests/test-quick-apply-any-approver.js
//
// Regression cho "⚡ Chỉ cần 1 người duyệt" — mở rộng "⚡ Áp Dụng Nhanh" (module-workflow.js) thêm tuỳ
// chọn thứ 4, ĐỘC LẬP với "để trống"/"🧭 Gán theo Chức Danh"/"👤 Gán Người Cụ Thể" (theo yêu cầu người
// dùng, 12/2026, kèm ảnh chụp màn Áp Dụng Nhanh: "bạn cho tôi cái mục mà giống ở trong chi tiết trong
// quy trình ấy chọn chỉ cần 1 người phê duyệt để tôi có thể áp dụng nhanh ở một bước nào đó nhé") — CÙNG
// cơ chế coApprovalMode đã có sẵn ở renderWorkflowTab()/module-itsupport-tier.js (cấu hình theo phòng
// ban/mức), chỉ khác là áp dụng ĐỒNG LOẠT cho mọi mục đang thiếu cấu hình trong phạm vi module đã chọn.
//
// Dựng lại đúng khuôn tests/test-quick-apply-people-mode.js — static server phục vụ public/ + Chromium
// thật, đăng nhập admin, điều hướng THẬT vào "Hệ Thống > 🔀 Nghiệp Vụ Nâng Cao > ⚡ Áp Dụng Nhanh".
//
// Kiểm tra:
//   A. renderQuickApplyPositionSteps() vẽ đúng checkbox "⚡ Chỉ cần 1 người duyệt" cho mỗi bước.
//   B. Checkbox ĐỘC LẬP với 3 lựa chọn approverMode kia — bật "⚡" + "🧭 Gán theo Chức Danh" CÙNG lúc
//      cho 1 bước KHÔNG tự tắt lẫn nhau (khác mutual exclusivity của approverMode).
//   C. Lưu cấu hình ra ĐÚNG coApprovalMode[1]='ANY'.
//   D. Áp dụng cho module CÓ supportsAnyApprover (CAR) -> deptWorkflows thật nhận ĐÚNG
//      coApprovalMode[1]='ANY'.
//   E. AN TOÀN: cùng 1 cấu hình gắn CẢ module CÓ (CAR) lẫn KHÔNG (BUDGET_APPROVE) hỗ trợ
//      supportsAnyApprover -> module CHƯA hỗ trợ LUÔN nhận coApprovalMode={} (rỗng) dù checkbox bật,
//      không bị áp dụng nhầm 1 hành vi chưa xác nhận an toàn.
//   F. editQuickApplyConfig() nạp lại đúng checkbox state.
//   G. resetQuickApplyConfigForm() dọn sạch state.
//   H. Danh sách cấu hình hiện đúng badge "⚡ N bước chỉ cần 1 người duyệt" + Xem Trước confirm() nêu rõ
//      module nào KHÔNG áp dụng được.
//
// Chạy: node server/tests/test-quick-apply-any-approver.js
'use strict';
const path = require('path');
const http = require('http');
const fs = require('fs');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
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

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass });
  console.log((pass ? 'PASS' : 'FAIL') + ': ' + name + (pass ? '' : '\n      ' + (detail || '')));
}

async function main() {
  const PORT = 9700 + Math.floor(Math.random() * 400);
  const server = await startStaticServer(PORT);
  const { chromium } = require('/opt/node22/lib/node_modules/playwright');
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', headless: true });
  const page = await browser.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err && err.message || err)));
  let lastConfirmMessage = '';

  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });

  await page.evaluate(() => {
    window.__alerts = [];
    window.alert = (m) => { window.__alerts.push(String(m)); };
    window.confirm = (m) => { window.__lastConfirmMessage = String(m); return true; };
    window.prompt = () => '';
    window.fetch = async (url, opts) => {
      const method = ((opts && opts.method) || 'GET').toUpperCase();
      if (method === 'GET') return { ok: false, status: 503, json: async () => ({ error: 'test' }) }; // không trả [] : trang tự tải lại dữ liệu ở nền sẽ xoá trắng DB dựng sẵn
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    Object.assign(DB, {
      depts: ['Phòng A', 'Phòng B'], stores: [], cats: [], deptAbbrs: {}, docCatAbbrs: {}, contractTypeAbbrs: {},
      jobTitles: [], storeJobTitles: [], submissionTypes: [], contractTypes: [], carTypes: [], uniformCatalog: [],
      itTicketCategories: [],
      workflows: [
        { id: 'WF_1STEP', name: 'Quy trình 1 bước', steps: [{ order: 1, name: 'Phê duyệt 1' }] },
        { id: 'WF_2STEP', name: 'Quy trình 2 bước', steps: [{ order: 1, name: 'B1' }, { order: 2, name: 'B2' }] }
      ],
      quickApplyConfigs: [],
      deptWorkflows: {},
      docs: [], submissions: [], submissionApprovalGroups: [], submissionTypeDeptWorkflows: {}, submissionDeptWorkflows: {},
      contracts: [], contractApprovalGroups: [], contractApprovalDeptWorkflows: {}, contractManageDeptWorkflows: {},
      meetings: [], meetingMinutes: [], meetingAttendeeTemplates: [],
      // CAR (supportsAnyApprover=true): cả Phòng A lẫn Phòng B đều TRỐNG.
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
      // BUDGET_APPROVE (KHÔNG supportsAnyApprover): cả 2 phòng ban cũng TRỐNG, dùng để kiểm tra module
      // này KHÔNG được áp dụng "⚡ Chỉ cần 1 người duyệt" dù cùng chọn trong 1 cấu hình với CAR.
      budgetEntries: [], budgetDeptWorkflows: {}, budgetApprovedDeptWorkflows: {}, budgetTemplates: [], budgetPeriods: [],
      reportPeriods: [], reportEntries: [], licenses: [], licenseTypes: [],
      operationOrders: [], operationOrderStoreTierWorkflows: {}, operationOrderHOTierWorkflows: {},
      operationStoreOpenings: [], operationStoreOpenDeptWorkflows: {},
      operationRepairs: [], operationRepairDeptWorkflows: {},
      operationWorkItems: [], operationExecutionPeriods: [], orgChartManagerOverrides: {},
      users: [], _versions: {}
    });

    const adminUser = {
      id: 1, username: 'admin', name: 'Quản Trị Viên Test', dept: 'Phòng A', jobTitle: 'Nhân viên',
      email: 'admin@test.local', phone: '0900000000', perms: { admin: true }, groupIds: [], permOverrides: null
    };
    DB.users.push(adminUser);
    finishLogin(adminUser);
  });

  // Điều hướng THẬT vào Hệ Thống > 🔀 Nghiệp Vụ Nâng Cao > ⚡ Áp Dụng Nhanh.
  await page.evaluate(() => document.querySelector('[data-op="switchTab"][data-arg0="system"]')?.click());
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.querySelector('#btnSystemTab')?.click());
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.querySelector('button[data-op-seq*="setSystemSubTab(ADVWORKFLOW)"]')?.click());
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.querySelector('#btnAdvWorkflowSubQuickApply')?.click());
  await page.waitForTimeout(1200);

  const ready = await page.evaluate(() => typeof collectQuickApplyUnconfiguredTargets === 'function' && typeof saveQuickApplyConfig === 'function' && typeof applyQuickApplyConfig === 'function');
  record('setup: module-workflow.js đã nạp xong qua điều hướng thật, các hàm cần test đã sẵn sàng', ready);
  if (!ready) { record('DỪNG SỚM — không thể tiếp tục vì hàm chưa nạp được', false, JSON.stringify(pageErrors)); await browser.close(); server.close(); return finish(); }

  // ===== A: chọn mẫu WF_2STEP + module CAR + BUDGET_APPROVE (1 CÓ, 1 KHÔNG supportsAnyApprover) =====
  await page.evaluate(() => {
    document.getElementById('qaTplSelect').value = 'WF_2STEP';
    renderQuickApplyPositionSteps();
    document.querySelectorAll('.qaModuleCheck').forEach(el => { el.checked = (el.value === 'CAR' || el.value === 'BUDGET_APPROVE'); });
  });
  const initialRender = await page.evaluate(() => ({
    hasToggleStep1: !!document.getElementById('qaAnyApproverToggle_qa_1'),
    hasToggleStep2: !!document.getElementById('qaAnyApproverToggle_qa_2'),
    checkedByDefault: document.getElementById('qaAnyApproverToggle_qa_1')?.checked
  }));
  record('A1. renderQuickApplyPositionSteps(): vẽ đúng checkbox "⚡ Chỉ cần 1 người duyệt" cho cả 2 bước', initialRender.hasToggleStep1 && initialRender.hasToggleStep2);
  record('A2. Checkbox mặc định KHÔNG tick (chưa cấu hình gì)', initialRender.checkedByDefault === false);

  // ===== B: ĐỘC LẬP với approverMode — bật "⚡" + "🧭 Gán theo Chức Danh" CÙNG bước, KHÔNG tự tắt lẫn nhau =====
  await page.evaluate(() => {
    document.getElementById('qaAnyApproverToggle_qa_1').checked = true;
    const posToggle = document.getElementById('qaPosModeToggle_qa_1');
    posToggle.checked = true;
    onQaStepPositionToggle('qa_1', posToggle);
  });
  const afterBothOn = await page.evaluate(() => ({
    anyApproverChecked: document.getElementById('qaAnyApproverToggle_qa_1')?.checked,
    posToggleChecked: document.getElementById('qaPosModeToggle_qa_1')?.checked
  }));
  record('B1. Bật "⚡ Chỉ cần 1 người duyệt" rồi bật thêm "🧭 Gán theo Chức Danh" CÙNG bước -> CẢ HAI vẫn cùng bật (không loại trừ lẫn nhau, khác 3 lựa chọn approverMode kia)',
    afterBothOn.anyApproverChecked === true && afterBothOn.posToggleChecked === true);
  // Tắt lại "Theo Chức Danh" cho sạch trước khi lưu (không cần chọn chức danh thật cho bài test này).
  await page.evaluate(() => {
    const posToggle = document.getElementById('qaPosModeToggle_qa_1');
    posToggle.checked = false;
    onQaStepPositionToggle('qa_1', posToggle);
  });

  // ===== C: lưu cấu hình, kiểm shape coApprovalMode =====
  await page.evaluate(() => saveQuickApplyConfig({ preventDefault() {} }));
  const afterCreate = await page.evaluate(() => DB.quickApplyConfigs);
  const configId = afterCreate[afterCreate.length - 1]?.id;
  const cfg = afterCreate.find(c => c.id === configId);
  record('C1. Lưu ĐÚNG coApprovalMode Bước 1 = "ANY", Bước 2 KHÔNG có', cfg?.coApprovalMode?.[1] === 'ANY' && cfg?.coApprovalMode?.[2] === undefined, JSON.stringify(cfg?.coApprovalMode));

  // ===== H1: badge danh sách cấu hình =====
  const badgeText = await page.evaluate(() => document.getElementById('quickApplyConfigList')?.textContent || '');
  record('H1. Danh sách cấu hình hiện badge "⚡ 1 bước chỉ cần 1 người duyệt"', badgeText.includes('⚡ 1 bước chỉ cần 1 người duyệt'));

  // ===== D + E: áp dụng — CAR (hỗ trợ) nhận coApprovalMode thật, BUDGET_APPROVE (chưa hỗ trợ) nhận {} =====
  await page.evaluate((id) => applyQuickApplyConfig(id), configId);
  await page.waitForTimeout(50);
  lastConfirmMessage = await page.evaluate(() => window.__lastConfirmMessage || '');
  const afterApply = await page.evaluate(() => ({
    carA: DB.carDeptWorkflows['Phòng A'], carB: DB.carDeptWorkflows['Phòng B'],
    budgetA: DB.budgetApprovedDeptWorkflows['Phòng A'], budgetB: DB.budgetApprovedDeptWorkflows['Phòng B']
  }));
  record('D1. Áp dụng: CAR Phòng A (supportsAnyApprover=true) nhận ĐÚNG coApprovalMode[1]="ANY"', afterApply.carA?.coApprovalMode?.[1] === 'ANY', JSON.stringify(afterApply.carA));
  record('D2. Áp dụng: CAR Phòng B CŨNG nhận ĐÚNG CÙNG cấu hình đó', afterApply.carB?.coApprovalMode?.[1] === 'ANY', JSON.stringify(afterApply.carB));
  record('E1. AN TOÀN: BUDGET_APPROVE Phòng A (CHƯA supportsAnyApprover) nhận coApprovalMode RỖNG dù checkbox đã bật — không bị áp dụng nhầm', JSON.stringify(afterApply.budgetA?.coApprovalMode || {}) === '{}', JSON.stringify(afterApply.budgetA));
  record('E2. AN TOÀN: BUDGET_APPROVE Phòng B CŨNG rỗng tương tự', JSON.stringify(afterApply.budgetB?.coApprovalMode || {}) === '{}', JSON.stringify(afterApply.budgetB));
  record('H2. Hộp thoại xác nhận trước khi Áp Dụng nêu RÕ module nào KHÔNG áp dụng được "⚡ Chỉ cần 1 người duyệt"', lastConfirmMessage.includes('KHÔNG áp dụng cho') && lastConfirmMessage.includes('Ngân Sách'), lastConfirmMessage);

  // ===== F: editQuickApplyConfig() nạp lại đúng state =====
  await page.evaluate((id) => editQuickApplyConfig(id), configId);
  const editState = await page.evaluate(() => ({
    anyApproverChecked: document.getElementById('qaAnyApproverToggle_qa_1')?.checked,
    anyApproverStep2Checked: document.getElementById('qaAnyApproverToggle_qa_2')?.checked
  }));
  record('F1. editQuickApplyConfig(): nạp lại ĐÚNG checkbox "⚡" Bước 1 (checked)', editState.anyApproverChecked === true);
  record('F2. editQuickApplyConfig(): Bước 2 vẫn KHÔNG tick (không rò lẫn giữa các bước)', editState.anyApproverStep2Checked === false);

  // ===== G: resetQuickApplyConfigForm() dọn sạch state =====
  await page.evaluate(() => resetQuickApplyConfigForm());
  const resetState = await page.evaluate(() => ({
    anyApproverChecked: document.getElementById('qaAnyApproverToggle_qa_1')?.checked,
    stepCount: document.querySelectorAll('#qaPositionStepsWrap > div').length
  }));
  record('G1. resetQuickApplyConfigForm(): #qaPositionStepsWrap vẫn vẽ đúng 2 bước (mẫu giữ nguyên)', resetState.stepCount === 2);
  record('G2. resetQuickApplyConfigForm(): checkbox "⚡" Bước 1 trở về KHÔNG tick (không rò state)', resetState.anyApproverChecked === false);

  record('Không có lỗi JS chưa bắt (pageerror) nào phát sinh trong suốt bài test', pageErrors.length === 0, JSON.stringify(pageErrors));

  await browser.close();
  server.close();
  finish();
}

function finish() {
  const total = results.length;
  const passed = results.filter(r => r.pass).length;
  console.log('');
  console.log(`${passed}/${total} scenarios passed.`);
  if (passed !== total) process.exitCode = 1;
}

main().catch(err => { console.error(err); process.exitCode = 1; });
