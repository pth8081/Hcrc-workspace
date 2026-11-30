// server/tests/demo-vpp-note-column-registration-flow.js
//
// DEMO thật (Playwright, chụp ảnh — không phải test tự động), cho đợt sửa lỗi người dùng báo cáo thật
// trên production (bản 31.72, kèm ảnh chụp màn hình): cột "Ghi Chú" của danh mục mặt hàng VPP chỉ mới
// hiện ở bảng xem-trước-khi-upload của admin, chưa lan tới bảng chọn mặt hàng lúc nhân viên đăng ký
// cũng như modal người duyệt xử lý. Chụp ảnh chứng minh:
//   1) Bảng "Chọn mặt hàng & số lượng" lúc nhân viên đăng ký giờ có cột Ghi Chú.
//   2) Modal "🖇️ Xử Lý Đăng Ký Văn Phòng Phẩm" (người duyệt mở) cũng có cột Ghi chú.
//
// Dựng lại đúng khuôn tests/test-vpp-note-column-registration-flow.js (xem file đó để biết đủ chi tiết
// hạ tầng server giả lập + fixture).
//
// Chạy: node server/tests/demo-vpp-note-column-registration-flow.js
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { validateAndPrepareCreate } = require('../lib/createValidation');
const recordActions = require('../lib/recordActions');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PORT = 8976;
const OUT_DIR = path.join(__dirname, '..', 'demo-screenshots', 'vpp-note-column-registration-flow');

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
  const budgetStatusMatch = url.pathname.match(/^\/api\/vpp\/dept-budget-status\/(\d+)$/);
  if (req.method === 'GET' && budgetStatusMatch) {
    return sendJson(res, 200, { dept: activeServerUser.dept, rate: 0, headcount: 0, totalBudget: 0, used: 0, remaining: 0 });
  }
  sendJson(res, 200, {});
});

const managerUser = {
  username: 'qlvpp_demo', name: 'Vũ Quản Lý VPP', dept: 'Phòng Hành Chính', role: 'STAFF',
  phone: '0966660002', email: 'qlvpp_demo@company.com', jobTitle: 'Trưởng phòng Hành Chính',
  active: true, perms: { vppManage: true }
};
const employeeUser = {
  username: 'nv_demo1', name: 'Hoàng Thị Minh Anh', dept: 'Phòng Kinh Doanh', role: 'STAFF',
  phone: '0977770002', email: 'nv_demo1@company.com', jobTitle: 'Nhân viên',
  active: true, perms: { vppRegisterCreate: true }
};
vppDeptWorkflows[employeeUser.dept] = { workflowId: 'WF_1STEP', approvers: { 1: [managerUser.username] } };

const CATALOG_ITEMS = [
  { code: 'VPP001', name: 'Bút bi Thiên Long', origin: 'Việt Nam', unit: 'Cây', spec: 'Mực xanh', price: 5000, note: 'Chỉ cấp cho khối Kinh Doanh' },
  { code: 'VPP002', name: 'Giấy A4', origin: 'Việt Nam', unit: 'Ram', spec: '70gsm', price: 65000, note: 'Hàng đặt theo yêu cầu, giao sau 1 tuần' },
  { code: 'VPP003', name: 'Kẹp giấy', origin: 'Trung Quốc', unit: 'Hộp', spec: 'Cỡ nhỏ', price: 15000, note: '' }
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
  _versions: {}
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
    // ===== Tạo kỳ đăng ký với danh mục có Ghi Chú =====
    await loginAs(page, managerUser);
    const v1 = await page.evaluate(async (catalogItems) => {
      switchTab('vpp');
      setVppSubTab('PERIODS');
      document.getElementById('vppNewPeriodName').value = 'Đăng ký VPP Q1/2027 — Demo Ghi Chú';
      const todayIso = new Date().toISOString().slice(0, 10);
      const endIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      document.getElementById('vppNewPeriodStart').value = todayIso;
      document.getElementById('vppNewPeriodEnd').value = endIso;
      document.getElementById('vppNewPeriodBudget').value = '0';
      renderVppDeptHeadcountTable();
      vppPendingCatalog = { items: catalogItems, fileUrl: '/uploads/vpp/catalog-demo.xlsx', fileName: 'catalog-demo.xlsx' };
      await saveVppPeriod();
      return DB.vppPeriods[0];
    }, CATALOG_ITEMS);

    // ===== Ảnh 1: bảng chọn mặt hàng lúc nhân viên đăng ký — có cột Ghi Chú =====
    await loginAs(page, employeeUser);
    await page.evaluate(async (periodId) => {
      switchTab('vpp');
      setVppSubTab('REGISTER');
      document.getElementById('vppRegPeriodSelect').value = String(periodId);
      await onVppRegPeriodChange();
      document.getElementById('vppItemQty_0').value = '3';
      document.getElementById('vppItemQty_1').value = '1';
      updateVppRegTotalDisplay();
    }, v1.id);
    await page.waitForTimeout(150);
    await shot(page, '#vppRegItemsWrap', '01-bang-chon-mat-hang-dang-ky-co-cot-ghi-chu.png',
      'Bảng "Chọn mặt hàng & số lượng" lúc nhân viên đăng ký — có cột Ghi Chú mới');

    // Gửi phê duyệt để có dữ liệu cho modal duyệt
    const v3 = await page.evaluate(async () => {
      await saveVppRegDraft();
      const regId = DB.vppRegistrations[0].id;
      await submitVppRegDraftAction(regId, true);
      if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
      return regId;
    });

    // ===== Ảnh 2: modal xử lý phê duyệt — có cột Ghi chú =====
    await loginAs(page, managerUser);
    await page.evaluate((regId) => { switchTab('vpp'); openVppRegModal(regId); }, v3);
    await page.waitForTimeout(150);
    await shot(page, '#vppRegModal > div:first-child', '02-modal-xu-ly-duyet-co-cot-ghi-chu.png',
      'Modal "🖇️ Xử Lý Đăng Ký Văn Phòng Phẩm" (người duyệt mở) — có cột Ghi chú trong bảng mặt hàng');

    console.log('\n✅ DEMO THÀNH CÔNG: cột Ghi Chú đã lan đúng tới bảng đăng ký của nhân viên và modal xử lý của người duyệt.');
    console.log('🖼️  Ảnh demo đã lưu tại:', OUT_DIR);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error('💥 Demo lỗi:', e); process.exitCode = 1; });
