// tests/test-vpp-request-changes-reason-visible.js — Regression cho phản hồi người dùng thật (kèm ảnh
// chụp màn hình): sau khi người duyệt bấm "🔄 Yêu Cầu Bổ Sung", người đăng ký ở danh sách Đăng Ký Văn
// Phòng Phẩm KHÔNG có cách nào xem lại LÝ DO (chỉ có "✏️ Sửa Nháp" + dropdown "Khác > Gửi phê duyệt",
// không có nút xem chi tiết/lịch sử nào) — chỉ biết được qua email (nếu còn giữ/tìm lại được).
//
// Đã sửa 3 việc ở module-vpp.js:
//   1. vppRegStatusBadge(): DRAFT do bị trả về bổ sung -> badge "✏️ Cần bổ sung — chờ sửa lại" (warning),
//      khác với DRAFT thường (chưa từng gửi) vẫn "📝 Nháp" (neutral) — phân biệt bằng
//      vppRegLastRequestChangesComment() (hành động CUỐI trong history là REQUEST_CHANGES).
//   2. renderVppRegistrations(): hiện NGAY lý do dưới badge trạng thái (không cần bấm gì) khi ở case 1.
//   3. Thêm "👁️ Xem Chi Tiết / Lịch Sử" vào dropdown "Khác" của hồ sơ NHÁP của chính mình -> mở lại
//      openVppRegModal() (coi được TOÀN BỘ lịch sử xử lý, không chỉ lần gần nhất).
//
// Cùng khuôn/hạ tầng tests/test-vpp-note-column-registration-flow.js (server giả lập gọi THẬT
// lib/createValidation.js/lib/recordActions.js/lib/workflowEngine.js).
//
// Chạy: node server/tests/test-vpp-request-changes-reason-visible.js

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { validateAndPrepareCreate } = require('../lib/createValidation');
const recordActions = require('../lib/recordActions');
const { applyWorkflowAction } = require('../lib/workflowEngine');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PORT = 8978;

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}${detail ? ' — ' + detail : ''}`);
}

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
  username: 'qlvpp_reason', name: 'Vũ Quản Lý VPP', dept: 'Phòng Hành Chính', role: 'STAFF',
  phone: '0966660004', email: 'qlvpp_reason@company.com', jobTitle: 'Trưởng phòng Hành Chính',
  active: true, perms: { vppManage: true }
};
const employeeUser = {
  username: 'nv_reason1', name: 'Đỗ Thị Hạnh', dept: 'Phòng Kinh Doanh', role: 'STAFF',
  phone: '0977770004', email: 'nv_reason1@company.com', jobTitle: 'Nhân viên',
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

  // ===================== 1 — tạo kỳ + nhân viên gửi đăng ký =====================
  await loginAs(page, managerUser);
  const v1 = await page.evaluate(async (catalogItems) => {
    switchTab('vpp');
    setVppSubTab('PERIODS');
    document.getElementById('vppNewPeriodName').value = 'Đăng ký VPP — kiểm tra hiện lý do bổ sung';
    const todayIso = new Date().toISOString().slice(0, 10);
    const endIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    document.getElementById('vppNewPeriodStart').value = todayIso;
    document.getElementById('vppNewPeriodEnd').value = endIso;
    document.getElementById('vppNewPeriodBudget').value = '0';
    renderVppDeptHeadcountTable();
    vppPendingCatalog = { items: catalogItems, fileUrl: '/uploads/vpp/catalog-reason-test.xlsx', fileName: 'catalog-reason-test.xlsx' };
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
    updateVppRegTotalDisplay();
    await saveVppRegDraft();
    const id = DB.vppRegistrations[0].id;
    await submitVppRegDraftAction(id, true);
    if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
    return id;
  }, v1.id);

  // ===================== 2 — người duyệt Yêu Cầu Bổ Sung kèm lý do =====================
  await loginAs(page, managerUser);
  const LY_DO = 'Vui lòng giảm số lượng Bút bi xuống còn 1 cây, phòng chỉ còn quỹ cho 1 người.';
  await page.evaluate(async ({ regId, lyDo }) => {
    switchTab('vpp');
    openVppRegModal(regId);
    document.getElementById('txtVppRegComment').value = lyDo;
    await processVppReg('REQUEST_CHANGES');
  }, { regId, lyDo: LY_DO });

  // ===================== 3 — người đăng ký quay lại danh sách: phải THẤY NGAY lý do (không cần bấm gì) =====================
  await loginAs(page, employeeUser);
  const v3 = await page.evaluate(async (lyDo) => {
    switchTab('vpp');
    setVppSubTab('REGISTER');
    renderVppRegistrations();
    const row = [...document.querySelectorAll('#vppRegTableBody tr')][0];
    const rowText = row ? row.textContent : '';
    const hasBadgeCanBoSung = rowText.includes('Cần bổ sung');
    const hasReasonInline = rowText.includes(lyDo);
    const hasPlainNhapBadge = rowText.includes('📝 Nháp');
    const otherOptionsSelect = row ? row.querySelector('select') : null;
    const otherOptionsLabels = otherOptionsSelect ? [...otherOptionsSelect.querySelectorAll('option')].map(o => o.textContent.trim()) : [];
    return { rowText, hasBadgeCanBoSung, hasReasonInline, hasPlainNhapBadge, otherOptionsLabels };
  }, LY_DO);

  record(
    'VPP Lý Do Bổ Sung: danh sách đổi badge DRAFT thành "✏️ Cần bổ sung — chờ sửa lại" (khác NHÁP thường)',
    v3.hasBadgeCanBoSung && !v3.hasPlainNhapBadge,
    `hasBadgeCanBoSung=${v3.hasBadgeCanBoSung} hasPlainNhapBadge=${v3.hasPlainNhapBadge}`
  );
  record(
    'VPP Lý Do Bổ Sung: lý do hiện NGAY trong dòng danh sách (không cần bấm vào đâu mới thấy)',
    v3.hasReasonInline,
    `rowText=${v3.rowText.slice(0, 300)}`
  );
  record(
    'VPP Lý Do Bổ Sung: dropdown "Khác" có thêm "👁️ Xem Chi Tiết / Lịch Sử" cho hồ sơ nháp của chính mình',
    v3.otherOptionsLabels.some(l => l.includes('Xem Chi Tiết')),
    `options=${JSON.stringify(v3.otherOptionsLabels)}`
  );

  // ===================== 4 — bấm "Xem Chi Tiết / Lịch Sử" -> modal mở đúng, hiện đúng lý do + chỉ-xem (không có nút Duyệt/Từ chối) =====================
  const v4 = await page.evaluate(async (regId) => {
    runVppRegAction(regId, 'viewDetail');
    await new Promise(r => setTimeout(r, 50));
    const modalVisible = !document.getElementById('vppRegModal').classList.contains('hidden');
    const historyHTML = document.getElementById('vppRegModalHistory').innerHTML;
    const actionBtnsHTML = document.getElementById('vppRegModalActionBtns').innerHTML;
    return { modalVisible, historyHTML, actionBtnsHTML };
  }, regId);

  record(
    'VPP Lý Do Bổ Sung: "Xem Chi Tiết / Lịch Sử" mở đúng modal, hiện đúng lý do REQUEST_CHANGES trong lịch sử',
    v4.modalVisible && v4.historyHTML.includes(LY_DO) && v4.historyHTML.includes('REQUEST_CHANGES'),
    `modalVisible=${v4.modalVisible} containsReason=${v4.historyHTML.includes(LY_DO)}`
  );
  record(
    'VPP Lý Do Bổ Sung: mở ở chế độ CHỈ XEM cho người đăng ký (không có nút Duyệt/Từ chối/Yêu cầu bổ sung)',
    v4.actionBtnsHTML.includes('chỉ có quyền xem') &&
    !v4.actionBtnsHTML.includes('confirmProcessVppReg'),
    `actionBtnsHTML=${v4.actionBtnsHTML}`
  );

  // ===================== 5 — kiểm tra NHÁP THƯỜNG (chưa từng gửi) KHÔNG bị gán nhầm badge "Cần bổ sung" =====================
  await loginAs(page, employeeUser);
  const v5 = await page.evaluate(async (periodId) => {
    switchTab('vpp');
    setVppSubTab('REGISTER');
    document.getElementById('vppRegPeriodSelect').value = String(periodId);
    await onVppRegPeriodChange();
    // Đây vẫn là NHÁP CŨ (đang sửa tiếp, không phải mới) — chỉ cần xác nhận hàm phân loại không gán
    // nhầm cho 1 hồ sơ KHÔNG có REQUEST_CHANGES ở cuối history (test trực tiếp hàm phân loại, không
    // phụ thuộc trạng thái UI phức tạp).
    const freshDraftNoHistory = { status: 'DRAFT', history: [] };
    const freshDraftWithOtherHistory = { status: 'DRAFT', history: [{ action: 'SUBMITTED' }] };
    const draftFromRequestChanges = { status: 'DRAFT', history: [{ action: 'REQUEST_CHANGES', comment: 'abc' }] };
    return {
      noHistory: vppRegLastRequestChangesComment(freshDraftNoHistory),
      otherHistory: vppRegLastRequestChangesComment(freshDraftWithOtherHistory),
      fromRequestChanges: vppRegLastRequestChangesComment(draftFromRequestChanges)
    };
  }, v1.id);

  record(
    'VPP Lý Do Bổ Sung: vppRegLastRequestChangesComment() trả về null cho nháp KHÔNG có REQUEST_CHANGES ở cuối history (không gán nhầm badge)',
    v5.noHistory === null && v5.otherHistory === null && v5.fromRequestChanges === 'abc',
    `noHistory=${v5.noHistory} otherHistory=${v5.otherHistory} fromRequestChanges=${v5.fromRequestChanges}`
  );

  // ===================== Tổng kết =====================
  await browser.close();
  server.close();

  const failed = results.filter(r => !r.pass);
  console.log(`\n${'='.repeat(70)}\nKẾT QUẢ: ${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) {
    console.log(`\n❌ ${failed.length} CASE THẤT BẠI:`);
    failed.forEach(f => console.log(`  - ${f.name}: ${f.detail}`));
    process.exitCode = 1;
  } else {
    console.log('\n✅ TẤT CẢ ĐỀU PASS');
  }
}

main().catch(e => { console.error('💥 Lỗi test:', e); process.exitCode = 1; });
