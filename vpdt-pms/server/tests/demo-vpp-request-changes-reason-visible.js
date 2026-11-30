// server/tests/demo-vpp-request-changes-reason-visible.js
//
// DEMO thật (Playwright, chụp ảnh), cho đợt sửa phản hồi người dùng (kèm ảnh chụp màn hình thật): sau khi
// người duyệt bấm "🔄 Yêu Cầu Bổ Sung", người đăng ký không có cách nào xem lại LÝ DO trên danh sách Đăng
// Ký Văn Phòng Phẩm (chỉ có "✏️ Sửa Nháp" + "Khác > Gửi phê duyệt", không nút xem chi tiết nào).
//
// Chụp ảnh chứng minh:
//   1) Dòng đăng ký giờ đổi badge "✏️ Cần bổ sung — chờ sửa lại" + hiện NGAY lý do ngay dưới badge,
//      không cần bấm vào đâu mới thấy.
//   2) Dropdown "Khác" có thêm "👁️ Xem Chi Tiết / Lịch Sử" để xem lại TOÀN BỘ lịch sử xử lý nếu cần.
//
// Dựng lại đúng khuôn tests/test-vpp-request-changes-reason-visible.js.
//
// Chạy: node server/tests/demo-vpp-request-changes-reason-visible.js
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { validateAndPrepareCreate } = require('../lib/createValidation');
const recordActions = require('../lib/recordActions');
const { applyWorkflowAction } = require('../lib/workflowEngine');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PORT = 8979;
const OUT_DIR = path.join(__dirname, '..', 'demo-screenshots', 'vpp-request-changes-reason-visible');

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
  username: 'qlvpp_demo2', name: 'Vũ Quản Lý VPP', dept: 'Phòng Hành Chính', role: 'STAFF',
  phone: '0966660005', email: 'qlvpp_demo2@company.com', jobTitle: 'Trưởng phòng Hành Chính',
  active: true, perms: { vppManage: true }
};
const employeeUser = {
  username: 'nv_demo2', name: 'Lê Thị Mai', dept: 'Phòng Kinh Doanh', role: 'STAFF',
  phone: '0977770005', email: 'nv_demo2@company.com', jobTitle: 'Nhân viên',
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
async function shot(page, selector, file, label) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await page.locator(selector).screenshot({ path: path.join(OUT_DIR, file) });
  console.log(`📸 ${label} ->`, file);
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
    // ===== Tạo kỳ + nhân viên gửi đăng ký =====
    await loginAs(page, managerUser);
    const v1 = await page.evaluate(async (catalogItems) => {
      switchTab('vpp');
      setVppSubTab('PERIODS');
      document.getElementById('vppNewPeriodName').value = 'Đăng ký VPP Q1/2027 — Demo Lý Do Bổ Sung';
      const todayIso = new Date().toISOString().slice(0, 10);
      const endIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      document.getElementById('vppNewPeriodStart').value = todayIso;
      document.getElementById('vppNewPeriodEnd').value = endIso;
      document.getElementById('vppNewPeriodBudget').value = '0';
      renderVppDeptHeadcountTable();
      vppPendingCatalog = { items: catalogItems, fileUrl: '/uploads/vpp/catalog-demo2.xlsx', fileName: 'catalog-demo2.xlsx' };
      await saveVppPeriod();
      return DB.vppPeriods[0];
    }, CATALOG_ITEMS);

    await loginAs(page, employeeUser);
    const regId = await page.evaluate(async (periodId) => {
      switchTab('vpp');
      setVppSubTab('REGISTER');
      document.getElementById('vppRegPeriodSelect').value = String(periodId);
      await onVppRegPeriodChange();
      document.getElementById('vppItemQty_0').value = '3';
      document.getElementById('vppItemQty_1').value = '1';
      updateVppRegTotalDisplay();
      await saveVppRegDraft();
      const id = DB.vppRegistrations[0].id;
      await submitVppRegDraftAction(id, true);
      if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
      return id;
    }, v1.id);

    // ===== Người duyệt Yêu Cầu Bổ Sung kèm lý do =====
    await loginAs(page, managerUser);
    const LY_DO = 'Số lượng Bút bi đăng ký vượt định mức, vui lòng giảm xuống còn 1 cây và gửi lại.';
    await page.evaluate(async ({ regId, lyDo }) => {
      switchTab('vpp');
      openVppRegModal(regId);
      document.getElementById('txtVppRegComment').value = lyDo;
      await processVppReg('REQUEST_CHANGES');
    }, { regId, lyDo: LY_DO });

    // ===== Ảnh 1: người đăng ký quay lại danh sách — thấy NGAY badge + lý do, không cần bấm gì =====
    await loginAs(page, employeeUser);
    await page.evaluate(() => { switchTab('vpp'); setVppSubTab('REGISTER'); renderVppRegistrations(); });
    await page.waitForTimeout(150);
    await shot(page, '#vppRegTableBody', '01-danh-sach-hien-ngay-ly-do-can-bo-sung.png',
      'Danh sách đăng ký — badge "Cần bổ sung" + hiện NGAY lý do ngay dưới badge, không cần bấm gì');

    // ===== Ảnh 2: "Khác ▾" là <select> gốc (buildActionCell, core.js) — menu thả xuống của trình duyệt
    // KHÔNG chụp được bằng screenshot headless (không nằm trong DOM render), nên chụp bằng cách liệt kê
    // đúng option label có trong value đó (đủ chứng minh tuỳ chọn mới đã có) =====
    const optLabels = await page.evaluate(() => {
      const select = document.querySelector('#vppRegTableBody tr select');
      return select ? [...select.querySelectorAll('option')].map(o => o.textContent.trim()) : [];
    });
    console.log(`\nCác lựa chọn trong dropdown "Khác" của hồ sơ nháp: ${JSON.stringify(optLabels)}`);

    // Chọn đúng "👁️ Xem Chi Tiết / Lịch Sử" — mở modal xem lại TOÀN BỘ lịch sử xử lý (chỉ-xem, không có
    // nút Duyệt/Từ chối vì đây không phải người duyệt).
    await page.evaluate(() => {
      const select = document.querySelector('#vppRegTableBody tr select');
      select.value = 'viewDetail';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(150);
    await shot(page, '#vppRegModal > div:first-child', '02-xem-chi-tiet-lich-su-chi-xem.png',
      '"👁️ Xem Chi Tiết / Lịch Sử" mở lại đúng modal, hiện đầy đủ lịch sử xử lý (chế độ chỉ xem)');

    console.log('\n✅ DEMO THÀNH CÔNG: người đăng ký giờ thấy NGAY lý do yêu cầu bổ sung trên danh sách, không cần tìm lại email.');
    console.log('🖼️  Ảnh demo đã lưu tại:', OUT_DIR);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error('💥 Demo lỗi:', e); process.exitCode = 1; });
