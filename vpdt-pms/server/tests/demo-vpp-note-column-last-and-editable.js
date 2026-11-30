// server/tests/demo-vpp-note-column-last-and-editable.js
//
// DEMO thật (Playwright, chụp ảnh), cho đợt sửa theo yêu cầu người dùng kèm ảnh chụp màn hình thật (bảng
// "Chọn mặt hàng & số lượng" lúc đăng ký VPP): "cho cột ghi chú đứng cuối sau cột số lượng và đảm bảo
// người đăng ký vpp phải ghi được vào đây khi đk vpp giống cột số lượng nhé". Chụp ảnh chứng minh:
//   1) Cột "Ghi Chú" đã dời xuống CUỐI CÙNG (sau "Số Lượng"), đúng thứ tự người dùng yêu cầu.
//   2) Cột "Ghi Chú" giờ là Ô NHẬP TỰ DO — người đăng ký gõ được trực tiếp, giống hệt ô Số Lượng (không
//      còn chỉ hiển thị tĩnh ghi chú có sẵn của danh mục).
//   3) Nội dung người đăng ký tự gõ được LƯU ĐÚNG vào hồ sơ đã gửi (không bị ghi đè lại bằng ghi chú gốc
//      của danh mục).
//
// Dựng lại đúng khuôn tests/test-vpp-note-column-registration-flow.js (server giả lập gọi THẬT
// lib/createValidation.js/lib/recordActions.js/lib/workflowEngine.js).
//
// Chạy: node server/tests/demo-vpp-note-column-last-and-editable.js
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { validateAndPrepareCreate } = require('../lib/createValidation');
const recordActions = require('../lib/recordActions');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PORT = 8980;
const OUT_DIR = path.join(__dirname, '..', 'demo-screenshots', 'vpp-note-column-last-and-editable');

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
  username: 'qlvpp_order', name: 'Vũ Quản Lý VPP', dept: 'Phòng Hành Chính', role: 'STAFF',
  phone: '0966660006', email: 'qlvpp_order@company.com', jobTitle: 'Trưởng phòng Hành Chính',
  active: true, perms: { vppManage: true }
};
const employeeUser = {
  username: 'nv_order1', name: 'Trần Văn Khánh', dept: 'Phòng Kinh Doanh', role: 'STAFF',
  phone: '0977770006', email: 'nv_order1@company.com', jobTitle: 'Nhân viên',
  active: true, perms: { vppRegisterCreate: true }
};
vppDeptWorkflows[employeeUser.dept] = { workflowId: 'WF_1STEP', approvers: { 1: [managerUser.username] } };

// Danh mục mô phỏng đúng loại mặt hàng trong ảnh người dùng gửi (USB, Túi Zip, Tomy A4, Thước Mika...)
const CATALOG_ITEMS = [
  { code: '3002291580', name: 'USB 16G (bảo hành 1 năm)', origin: 'Trung Quốc', unit: 'Cái', spec: '', price: 150000, note: '' },
  { code: '3002278480', name: 'Túi Zip số 3', origin: 'Việt Nam', unit: 'Tệp', spec: '', price: 15000, note: '' },
  { code: '3002278418', name: 'Tomy A4', origin: 'Đài Loan', unit: 'Ram', spec: '100 tờ/ram', price: 120000, note: '' },
  { code: '3002281318', name: 'Thước Mika 50cm Deli-6250', origin: 'Trung Quốc', unit: 'Cái', spec: '', price: 10000, note: '' }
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
    // ===== Tạo kỳ đăng ký T12.2026 (giống tên kỳ trong ảnh người dùng gửi) =====
    await loginAs(page, managerUser);
    const v1 = await page.evaluate(async (catalogItems) => {
      switchTab('vpp');
      setVppSubTab('PERIODS');
      document.getElementById('vppNewPeriodName').value = 'Đăng ký VPP T12.2026';
      const todayIso = new Date().toISOString().slice(0, 10);
      const endIso = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      document.getElementById('vppNewPeriodStart').value = todayIso;
      document.getElementById('vppNewPeriodEnd').value = endIso;
      document.getElementById('vppNewPeriodBudget').value = '800.000';
      renderVppDeptHeadcountTable();
      document.querySelector('#vppDeptHeadcountBody tr[data-vpp-dept="Phòng Kinh Doanh"] .vpp-headcount-input').value = '1';
      vppPendingCatalog = { items: catalogItems, fileUrl: '/uploads/vpp/catalog-order.xlsx', fileName: 'catalog-order.xlsx' };
      await saveVppPeriod();
      return DB.vppPeriods[0];
    }, CATALOG_ITEMS);

    // ===== Ảnh 1: bảng chọn mặt hàng — cột Ghi Chú ĐÃ DỜI XUỐNG CUỐI, vẫn rỗng (trước khi gõ) =====
    await loginAs(page, employeeUser);
    await page.evaluate(async (periodId) => {
      switchTab('vpp');
      setVppSubTab('REGISTER');
      document.getElementById('vppRegPeriodSelect').value = String(periodId);
      await onVppRegPeriodChange();
    }, v1.id);
    await page.waitForTimeout(150);
    await shot(page, '#vppRegItemsWrap', '01-cot-ghi-chu-da-doi-xuong-cuoi-sau-so-luong.png',
      'Bảng chọn mặt hàng — cột "Ghi Chú" đã dời xuống CUỐI CÙNG, ngay sau "Số Lượng"');

    // ===== Ảnh 2: người đăng ký nhập Số Lượng + GÕ TRỰC TIẾP vào ô Ghi Chú (giống ô Số Lượng) =====
    await page.evaluate(() => {
      document.getElementById('vppItemQty_0').value = '2'; // USB 16G x2
      document.getElementById('vppItemNote_0').value = 'Cấp cho phòng họp tầng 3, cần gấp trong tuần.';
      document.getElementById('vppItemQty_2').value = '1'; // Tomy A4 x1
      document.getElementById('vppItemNote_2').value = 'Dùng in hợp đồng, ưu tiên giao trước.';
      updateVppRegTotalDisplay();
    });
    await page.waitForTimeout(100);
    await shot(page, '#vppRegItemsWrap', '02-nguoi-dang-ky-tu-go-ghi-chu-vao-cot-cuoi.png',
      'Người đăng ký tự gõ Ghi Chú riêng cho từng mặt hàng, ngay cạnh Số Lượng — giống hệt cách nhập Số Lượng');

    // ===== Gửi đăng ký, xác nhận ghi chú TỰ GÕ được lưu đúng vào hồ sơ =====
    const result = await page.evaluate(async () => {
      await saveVppRegDraft();
      const regId = DB.vppRegistrations[0].id;
      await submitVppRegDraftAction(regId, true);
      if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
      const item = DB.vppRegistrations.find(r => r.id === regId);
      return { status: item.status, items: item.items };
    });
    console.log(`\n✅ Hồ sơ đã gửi (status=${result.status}), items[].note lưu đúng ghi chú người đăng ký đã gõ:`);
    console.log(JSON.stringify(result.items.map(it => ({ name: it.name, qty: it.qty, note: it.note })), null, 2));
    const ok = result.status === 'PENDING' &&
      result.items.find(it => it.name === 'USB 16G (bảo hành 1 năm)')?.note === 'Cấp cho phòng họp tầng 3, cần gấp trong tuần.' &&
      result.items.find(it => it.name === 'Tomy A4')?.note === 'Dùng in hợp đồng, ưu tiên giao trước.';
    if (!ok) throw new Error('❌ Ghi chú người đăng ký tự gõ KHÔNG được lưu đúng vào hồ sơ.');

    console.log('\n✅ DEMO THÀNH CÔNG: cột Ghi Chú đã dời xuống cuối (sau Số Lượng) và người đăng ký ghi được trực tiếp vào đây, lưu đúng vào hồ sơ đã gửi.');
    console.log('🖼️  Ảnh demo đã lưu tại:', OUT_DIR);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error('💥 Demo lỗi:', e); process.exitCode = 1; });
