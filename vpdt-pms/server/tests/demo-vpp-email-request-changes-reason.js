// server/tests/demo-vpp-email-request-changes-reason.js
//
// DEMO thật (Playwright, chụp ảnh — không phải test tự động), trả lời câu hỏi người dùng: "email VPP Yêu
// Cầu Bổ Sung đã có dòng lý do chưa?" — chụp ảnh chứng minh bản email HTML thật gửi cho người đăng ký khi
// người duyệt bấm "🔄 Yêu Cầu Bổ Sung" (processVppReg('REQUEST_CHANGES'), module-vpp.js) ĐÃ có sẵn khối
// "📝 Lý do yêu cầu bổ sung" (EMAIL_REASON_ROW_LABEL.NOTIFY_REQUEST_CHANGES, core.js) hiện đúng nội dung
// người duyệt gõ vào ô "Ghi Chú / Lý Do Từ Chối" của modal xử lý — tính năng này đã có từ đợt thiết kế lại
// mẫu email chuyên nghiệp (11/2026), không phải thêm mới ở đợt này.
//
// Cách làm: dựng lại đúng khuôn tests/test-vpp-note-column-registration-flow.js (server giả lập + gọi
// thật lib/createValidation.js/lib/recordActions.js/lib/workflowEngine.js), đưa 1 đăng ký VPP tới PENDING,
// rồi người duyệt bấm "Yêu Cầu Bổ Sung" kèm lý do — chặn lại window.dispatchRealEmail() (core.js) để lấy
// ĐÚNG bản HTML thật sẽ gửi đi (tham số thứ 5), ghi ra file rồi mở lại bằng Playwright để chụp ảnh y hệt
// người nhận sẽ thấy trong hộp thư.
//
// Chạy: node server/tests/demo-vpp-email-request-changes-reason.js
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { validateAndPrepareCreate } = require('../lib/createValidation');
const recordActions = require('../lib/recordActions');
const { applyWorkflowAction } = require('../lib/workflowEngine');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PORT = 8977;
const OUT_DIR = path.join(__dirname, '..', 'demo-screenshots', 'vpp-email-request-changes-reason');

const store = { vppPeriods: [], vppRegistrations: [], vppExcludedJobTitles: [] };
let activeServerUser = null;
const vppDeptWorkflows = {};

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let chunks = '';
    req.on('data', (c) => { chunks += c; });
    req.on('end', () => { try { resolve(chunks ? JSON.parse(chunks) : {}); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(INDEX_HTML_PATH, 'utf8'));
    return;
  }
  if (req.method === 'GET' && url.pathname.startsWith('/js/')) {
    const PUBLIC_DIR = path.join(__dirname, '..', 'public');
    const filePath = path.join(PUBLIC_DIR, decodeURIComponent(url.pathname));
    if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
    return fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found: ' + url.pathname); }
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(data);
    });
  }
  if (req.method === 'GET' && url.pathname.startsWith('/fragments/')) {
    const PUBLIC_DIR = path.join(__dirname, '..', 'public');
    const filePath = path.join(PUBLIC_DIR, decodeURIComponent(url.pathname));
    if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
    return fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found: ' + url.pathname); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
  }

  const createMatch = url.pathname.match(/^\/api\/create\/(vppPeriods|vppRegistrations)$/);
  if (req.method === 'POST' && createMatch) {
    const moduleKey = createMatch[1];
    const body = await readBody(req);
    const collection = moduleKey === 'vppPeriods' ? store.vppPeriods : store.vppRegistrations;
    const appData = moduleKey === 'vppRegistrations'
      ? { vppPeriods: store.vppPeriods, vppExcludedJobTitles: store.vppExcludedJobTitles }
      : {};
    try {
      const item = validateAndPrepareCreate(moduleKey, body, activeServerUser, collection, appData);
      collection.push(item);
      return sendJson(res, 200, { ok: true, item });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message });
    }
  }
  const submitMatch = url.pathname.match(/^\/api\/records\/vppRegistrations\/(\d+)\/submit$/);
  if (req.method === 'POST' && submitMatch) {
    const item = store.vppRegistrations.find((r) => r.id === Number(submitMatch[1]));
    if (!item) return sendJson(res, 404, { error: 'Không tìm thấy hồ sơ' });
    const period = store.vppPeriods.find((p) => p.id === item.periodId);
    const siblingRegs = store.vppRegistrations.filter((r) =>
      r.id !== item.id && r.periodId === item.periodId && r.dept === item.dept &&
      (r.status === 'PENDING' || r.status === 'APPROVED'));
    try {
      const updated = recordActions.submitVppRegistration(activeServerUser, item, period, siblingRegs);
      return sendJson(res, 200, { ok: true, item: updated });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message });
    }
  }
  const updateMatch = url.pathname.match(/^\/api\/records\/vppRegistrations\/(\d+)\/update$/);
  if (req.method === 'POST' && updateMatch) {
    const body = await readBody(req);
    const item = store.vppRegistrations.find((r) => r.id === Number(updateMatch[1]));
    if (!item) return sendJson(res, 404, { error: 'Không tìm thấy hồ sơ' });
    const period = store.vppPeriods.find((p) => p.id === item.periodId);
    try {
      const updated = recordActions.updateVppRegistrationDraft(activeServerUser, item, body, period);
      return sendJson(res, 200, { ok: true, item: updated });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message });
    }
  }
  const workflowMatch = url.pathname.match(/^\/api\/workflow\/vppRegistrations\/(\d+)\/(approve|reject|request-changes)$/);
  if (req.method === 'POST' && workflowMatch) {
    const item = store.vppRegistrations.find((r) => r.id === Number(workflowMatch[1]));
    if (!item) return sendJson(res, 404, { error: 'Không tìm thấy hồ sơ' });
    const body = await readBody(req);
    const actionMap = { approve: 'APPROVE', reject: 'REJECT', 'request-changes': 'REQUEST_CHANGES' };
    try {
      const outcome = applyWorkflowAction({
        moduleKey: 'vppRegistrations', item, action: actionMap[workflowMatch[2]],
        user: activeServerUser, comment: body.comment, extraFields: {},
        appData: { vppDeptWorkflows, workflows: [] },
        existingCollection: store.vppRegistrations
      });
      return sendJson(res, 200, { ok: true, item: outcome.item, transition: outcome.transition });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message });
    }
  }
  const budgetStatusMatch = url.pathname.match(/^\/api\/vpp\/dept-budget-status\/(\d+)$/);
  if (req.method === 'GET' && budgetStatusMatch) {
    return sendJson(res, 200, { dept: activeServerUser.dept, rate: 0, headcount: 0, totalBudget: 0, used: 0, remaining: 0 });
  }
  sendJson(res, 200, {});
});

const managerUser = {
  username: 'qlvpp_email', name: 'Vũ Quản Lý VPP', dept: 'Phòng Hành Chính', role: 'STAFF',
  phone: '0966660003', email: 'qlvpp_email@company.com', jobTitle: 'Trưởng phòng Hành Chính',
  active: true, perms: { vppManage: true }
};
const employeeUser = {
  username: 'nv_email1', name: 'Nguyễn Văn Tâm', dept: 'Phòng Kinh Doanh', role: 'STAFF',
  phone: '0977770003', email: 'nv_email1@company.com', jobTitle: 'Nhân viên',
  active: true, perms: { vppRegisterCreate: true }
};
vppDeptWorkflows[employeeUser.dept] = { workflowId: 'WF_1STEP', approvers: { 1: [managerUser.username] } };

const CATALOG_ITEMS = [
  { code: 'VPP001', name: 'Bút bi Thiên Long', origin: 'Việt Nam', unit: 'Cây', spec: 'Mực xanh', price: 5000, note: '' },
  { code: 'VPP002', name: 'Giấy A4', origin: 'Việt Nam', unit: 'Ram', spec: '70gsm', price: 65000, note: '' }
];

const seedDB = {
  depts: ['Phòng Kinh Doanh', 'Phòng Hành Chính'],
  cats: [], stores: [],
  jobTitles: ['Nhân viên', 'Trưởng phòng Hành Chính'],
  submissionTypes: [], contractTypes: [], carTypes: [],
  users: [managerUser, employeeUser],
  meetings: [], meetingMinutes: [], meetingAttendeeTemplates: [],
  carRegs: [], carDeptWorkflows: {},
  tasks: [], permGroups: [], vppExcludeGroups: [], vppExcludedJobTitles: [], workflowParticipatingDepts: [],
  vppPeriods: [], vppRegistrations: [], vppDeptWorkflows,
  budgetEntries: [], budgetDeptWorkflows: {},
  itPriceApprovals: [], itPriceDeptWorkflows: {},
  approvalEmailConfig: {}, _versions: {}
};

async function loginAs(page, user) {
  activeServerUser = user;
  await page.evaluate((u) => { window.__alerts = []; finishLogin(u); }, user);
}

async function main() {
  await new Promise((resolve) => server.listen(PORT, resolve));
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', headless: true });
  const page = await browser.newPage();
  page.on('pageerror', (err) => console.error('PAGE ERROR:', err.message));
  await page.goto(`http://localhost:${PORT}/`);

  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));
  await page.evaluate(() => Promise.all(Object.keys(typeof TAB_SECTION_FRAGMENT !== 'undefined' ? TAB_SECTION_FRAGMENT : {}).map(k => loadTabSectionHtml(k))));
  await page.evaluate((seed) => {
    window.__alerts = [];
    window.alert = (m) => { window.__alerts.push(String(m)); };
    window.showApprovalToast = (m) => { window.__alerts.push(String(m)); };
    window.confirm = () => true;
    Object.assign(DB, seed);
  }, seedDB);

  try {
    // ===== Tạo kỳ + nhân viên gửi đăng ký lên PENDING =====
    await loginAs(page, managerUser);
    const v1 = await page.evaluate(async (catalogItems) => {
      switchTab('vpp');
      setVppSubTab('PERIODS');
      document.getElementById('vppNewPeriodName').value = 'Đăng ký VPP — Demo Email Yêu Cầu Bổ Sung';
      const todayIso = new Date().toISOString().slice(0, 10);
      const endIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      document.getElementById('vppNewPeriodStart').value = todayIso;
      document.getElementById('vppNewPeriodEnd').value = endIso;
      document.getElementById('vppNewPeriodBudget').value = '0';
      renderVppDeptHeadcountTable();
      vppPendingCatalog = { items: catalogItems, fileUrl: '/uploads/vpp/catalog-email-demo.xlsx', fileName: 'catalog-email-demo.xlsx' };
      await saveVppPeriod();
      return DB.vppPeriods[0];
    }, CATALOG_ITEMS);

    await loginAs(page, employeeUser);
    const regId = await page.evaluate(async (periodId) => {
      switchTab('vpp');
      setVppSubTab('REGISTER');
      document.getElementById('vppRegPeriodSelect').value = String(periodId);
      await onVppRegPeriodChange();
      document.getElementById('vppItemQty_0').value = '2';
      document.getElementById('vppItemQty_1').value = '1';
      updateVppRegTotalDisplay();
      await saveVppRegDraft();
      const id = DB.vppRegistrations[0].id;
      await submitVppRegDraftAction(id, true);
      if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
      return id;
    }, v1.id);

    // ===== Người duyệt mở modal, nhập lý do, bấm "🔄 Yêu Cầu Bổ Sung" — chặn dispatchRealEmail() để lấy HTML thật =====
    await loginAs(page, managerUser);
    const LY_DO = 'Số lượng Giấy A4 đăng ký vượt định mức tháng của phòng, vui lòng giảm xuống còn 1 ram và đăng ký lại.';
    const captured = await page.evaluate(async ({ regId, lyDo }) => {
      switchTab('vpp');
      openVppRegModal(regId);
      document.getElementById('txtVppRegComment').value = lyDo;

      let capturedHtml = null;
      let capturedSubject = null;
      let capturedRecipients = null;
      const original = window.dispatchRealEmail;
      window.dispatchRealEmail = (recipients, subject, bodyText, context, html) => {
        capturedHtml = html; capturedSubject = subject; capturedRecipients = recipients;
      };
      await processVppReg('REQUEST_CHANGES');
      window.dispatchRealEmail = original;
      return { html: capturedHtml, subject: capturedSubject, recipients: capturedRecipients, alerts: window.__alerts.slice() };
    }, { regId, lyDo: LY_DO });

    if (!captured.html) throw new Error('❌ Không bắt được HTML email nào — dispatchRealEmail() không được gọi (kiểm tra lại isApprovalEmailSuppressed()/cấu hình email trước khi kết luận).');

    const hasReasonLabel = captured.html.includes('📝 Lý do yêu cầu bổ sung');
    const hasReasonText = captured.html.includes(LY_DO);
    console.log(`\nSubject: ${captured.subject}`);
    console.log(`Người nhận: ${JSON.stringify(captured.recipients)}`);
    console.log(`Có nhãn "📝 Lý do yêu cầu bổ sung"? ${hasReasonLabel}`);
    console.log(`Có đúng nội dung lý do đã nhập? ${hasReasonText}`);
    if (!hasReasonLabel || !hasReasonText) {
      throw new Error('❌ Email KHÔNG có đủ khối "Lý do yêu cầu bổ sung" như kỳ vọng — cần kiểm tra lại core.js.');
    }

    // ===== Chụp ảnh: mở bản HTML email thật bằng 1 trang riêng =====
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const emailPage = await browser.newPage();
    await emailPage.setContent(captured.html, { waitUntil: 'load' });
    await emailPage.waitForTimeout(100);
    await emailPage.screenshot({ path: path.join(OUT_DIR, '01-email-vpp-yeu-cau-bo-sung-co-dong-ly-do.png'), fullPage: true });
    await emailPage.close();
    console.log('\n📸 Ảnh email thật (có khối "📝 Lý do yêu cầu bổ sung") -> 01-email-vpp-yeu-cau-bo-sung-co-dong-ly-do.png');

    console.log('\n✅ XÁC NHẬN: email "Yêu Cầu Bổ Sung" của VPP ĐÃ có sẵn dòng/khối Lý Do (tính năng có từ đợt thiết kế mẫu email chuyên nghiệp 11/2026, không phải thiếu).');
    console.log('🖼️  Ảnh demo đã lưu tại:', OUT_DIR);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error('💥 Demo lỗi:', e); process.exitCode = 1; });
