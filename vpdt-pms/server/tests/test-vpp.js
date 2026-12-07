// tests/test-vpp.js — Regression suite for module "Văn Phòng Phẩm" (VPP, DB key `vpp`, child of
// `hanhchinh`): registration period creation, catalog-driven item registration (NHÁP/Sửa/Gửi), a
// period-closed submission block, and the per-department approval workflow including "Yêu Cầu Bổ Sung".
//
// Same approach as test-minutes.js / test-meeting-car.js (see those files' headers for the full
// rationale): no real SQL Server is available, so a tiny local http.createServer implements the handful
// of /api/create|records|workflow routes this module calls, but backed by the REAL server logic modules
// `../lib/createValidation.js` (validateAndPrepareCreate — the exact function routes/create.js calls,
// including the vppCatalog.js item-vs-catalog validation and the "kỳ đã đóng" check), `../lib/
// recordActions.js` (updateVppRegistrationDraft/submitVppRegistration/closeVppPeriod — the exact
// functions routes/records.js calls, including the per-person budget cap enforced again server-side),
// and `../lib/workflowEngine.js` (applyWorkflowAction — the exact approve/reject/request-changes engine
// routes/workflow.js calls). Only the SQL storage layer is swapped for plain in-memory arrays, and only
// HTTP auth is swapped for a Node-side "activeServerUser" the test sets directly.
//
// The Excel/CSV catalog upload itself (POST /api/vpp/parse-catalog, backed by lib/vppCatalog.js +
// ExcelJS) is not driven through a real <input type=file> here — headless file-input automation adds
// little signal over directly checking the parsed shape, so the test seeds `vppPendingCatalog` (the
// exact in-page variable createVppPeriod() reads after a real upload) with a realistic parsed catalog
// and exercises everything downstream of that from the real code (createVppPeriod() itself, dept
// headcount table, budget math, and the server-side catalog item validation for every registration).

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { validateAndPrepareCreate } = require('../lib/createValidation');
const recordActions = require('../lib/recordActions');
const { applyWorkflowAction } = require('../lib/workflowEngine');
const { resolveVppDeptBudget, calcItemsTotal: calcVppItemsTotal } = require('../lib/vppCatalog');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PORT = 8973;

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}${detail ? ' — ' + detail : ''}`);
}

// ===================== In-memory "server" state =====================
// vppExcludedJobTitles: mirrors the AppData key admin's "Nhóm Không Cấp Văn Phòng Phẩm" saves to
// (POST /api/data/vppExcludedJobTitles, see handler below) — kept as REAL server-side state (not just
// asserted from window.DB) so the server-side create validation below reads the SAME value the admin
// UI actually persisted, exactly like appData in production (lib/createValidation.js).
const store = { vppPeriods: [], vppRegistrations: [], vppExcludedJobTitles: [] };
let activeServerUser = null;
const vppDeptWorkflows = {}; // phòng ban -> { workflowId, approvers: {1:[username,...]} } — cấu hình quy trình duyệt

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

  // Tài nguyên JS ngoài index.html — public/index.html giờ tải JS qua nhiều
  // <script src="/js/...">  thay vì 1 khối inline (xem VERSION.md "Tách JS ra file ngoài") — phục vụ
  // tĩnh trực tiếp từ public/js/, khớp đúng cách server.js thật serve (express.static(public/)).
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

  // /fragments/*.html (v23.11): khung HTML tách lười (TAB_SECTION_FRAGMENT/loadTabSectionHtml, core.js)
  // — THIẾU route này khiến mọi request rơi vào nhánh catch-all mặc định (thường trả 200 body rỗng/{}),
  // loadTabSectionHtml() coi là THÀNH CÔNG (status 200) và gán luôn nội dung sai vào innerHTML section,
  // khiến section trông như đã nạp xong nhưng thực chất trống rỗng (bug thật, xem test-meeting-car.js).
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

  const closeMatch = url.pathname.match(/^\/api\/records\/vppPeriods\/(\d+)\/close$/);
  if (req.method === 'POST' && closeMatch) {
    const item = store.vppPeriods.find((p) => p.id === Number(closeMatch[1]));
    if (!item) return sendJson(res, 404, { error: 'Không tìm thấy hồ sơ' });
    try {
      const updated = recordActions.closeVppPeriod(activeServerUser, item);
      return sendJson(res, 200, { ok: true, item: updated });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.message });
    }
  }

  const submitMatch = url.pathname.match(/^\/api\/records\/vppRegistrations\/(\d+)\/submit$/);
  if (req.method === 'POST' && submitMatch) {
    const item = store.vppRegistrations.find((r) => r.id === Number(submitMatch[1]));
    if (!item) return sendJson(res, 404, { error: 'Không tìm thấy hồ sơ' });
    const period = store.vppPeriods.find((p) => p.id === item.periodId);
    // siblingRegs: mirror routes/records.js — các đăng ký KHÁC cùng kỳ + cùng phòng, đang PENDING/APPROVED
    // (thứ tự thực thi trong test là tuần tự nên không cần mô phỏng withAppLock ở đây).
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

  // GET /api/vpp/dept-budget-status/:periodId — mirror routes/vppCatalog.js: trạng thái quỹ ngân sách
  // CỦA ĐÚNG PHÒNG BAN activeServerUser, đọc bằng resolveVppDeptBudget() THẬT (lib/vppCatalog.js) +
  // "used" cộng dồn các đăng ký PENDING/APPROVED cùng kỳ+cùng phòng trong store.
  const budgetStatusMatch = url.pathname.match(/^\/api\/vpp\/dept-budget-status\/(\d+)$/);
  if (req.method === 'GET' && budgetStatusMatch) {
    const periodId = Number(budgetStatusMatch[1]);
    const period = store.vppPeriods.find((p) => p.id === periodId);
    if (!period) return sendJson(res, 404, { error: 'Không tìm thấy kỳ đăng ký' });
    const dept = activeServerUser.dept;
    const { rate, headcount, totalBudget } = resolveVppDeptBudget(period, dept);
    let used = 0;
    if (totalBudget > 0) {
      used = store.vppRegistrations
        .filter((r) => r.periodId === periodId && r.dept === dept && (r.status === 'PENDING' || r.status === 'APPROVED'))
        .reduce((sum, r) => sum + calcVppItemsTotal(r.items), 0);
    }
    return sendJson(res, 200, { dept, rate, headcount, totalBudget, used, remaining: Math.max(0, totalBudget - used) });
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

  // POST /api/data/vppExcludedJobTitles — real persistence for saveVppExcludedJobTitles() (khối 17
  // admin UI), so the create-validation check above (appData.vppExcludedJobTitles) sees the SAME value
  // the admin actually saved, exactly like production (routes/data.js -> lib/appData.js AppData row).
  if (req.method === 'POST' && url.pathname === '/api/data/vppExcludedJobTitles') {
    const body = await readBody(req);
    store.vppExcludedJobTitles = Array.isArray(body) ? body : [];
    return sendJson(res, 200, { ok: true });
  }

  sendJson(res, 200, {});
});

// ===================== Fixtures =====================
const managerUser = {
  username: 'qlvpp1', name: 'Vũ Quản Lý VPP', dept: 'Phòng Hành Chính', role: 'STAFF',
  phone: '0966666666', email: 'qlvpp@company.com', jobTitle: 'Trưởng phòng Hành Chính',
  active: true, perms: { vppManage: true }
};
const employeeUser = {
  username: 'nv_kd2', name: 'Hoàng Thị Nhân Viên', dept: 'Phòng Kinh Doanh', role: 'STAFF',
  phone: '0977777777', email: 'nv2@company.com', jobTitle: 'Nhân viên',
  active: true, perms: { vppRegisterCreate: true }
};
// jobTitle này sẽ được thêm vào "Nhóm Không Cấp Văn Phòng Phẩm" (vppExcludedJobTitles) ở kịch bản V9 —
// cùng phòng ban + cùng quyền vppRegisterCreate với employeeUser để cô lập đúng 1 biến khác nhau
// (jobTitle) khi so sánh hành vi bị loại trừ.
const excludedUser = {
  username: 'nv_baove1', name: 'Đặng Văn Bảo Vệ', dept: 'Phòng Kinh Doanh', role: 'STAFF',
  phone: '0988888888', email: 'baove1@company.com', jobTitle: 'Bảo vệ',
  active: true, perms: { vppRegisterCreate: true }
};
// 2 nhân viên CÙNG PHÒNG "Phòng Kỹ Thuật" — dùng riêng cho kịch bản V10 (quỹ ngân sách CHUNG của cả
// phòng, chia sẻ giữa nhiều người, KHÔNG còn giới hạn riêng từng người — xem lib/recordActions.js
// submitVppRegistration()).
const employeeUser3 = {
  username: 'nv_kt1', name: 'Lê Văn Kỹ Thuật', dept: 'Phòng Kỹ Thuật', role: 'STAFF',
  phone: '0911111111', email: 'kt1@company.com', jobTitle: 'Nhân viên',
  active: true, perms: { vppRegisterCreate: true }
};
const employeeUser4 = {
  username: 'nv_kt2', name: 'Phạm Thị Kỹ Thuật', dept: 'Phòng Kỹ Thuật', role: 'STAFF',
  phone: '0922222222', email: 'kt2@company.com', jobTitle: 'Nhân viên',
  active: true, perms: { vppRegisterCreate: true }
};

vppDeptWorkflows[employeeUser.dept] = { workflowId: 'WF_1STEP', approvers: { 1: [managerUser.username] } };
vppDeptWorkflows['Phòng Kỹ Thuật'] = { workflowId: 'WF_1STEP', approvers: { 1: [managerUser.username] } };

const CATALOG_ITEMS = [
  { code: 'VPP001', name: 'Bút bi Thiên Long', origin: 'Việt Nam', unit: 'Cây', spec: 'Mực xanh', price: 5000 },
  { code: 'VPP002', name: 'Giấy A4', origin: 'Việt Nam', unit: 'Ram', spec: '70gsm', price: 65000 },
  { code: 'VPP003', name: 'Kẹp giấy', origin: 'Trung Quốc', unit: 'Hộp', spec: 'Cỡ nhỏ', price: 15000 }
];

const seedDB = {
  depts: ['Phòng Kinh Doanh', 'Phòng Hành Chính', 'Phòng Kỹ Thuật'],
  cats: [], stores: [],
  jobTitles: ['Nhân viên', 'Trưởng phòng Hành Chính', 'Bảo vệ'],
  submissionTypes: [], contractTypes: [], carTypes: [],
  users: [managerUser, employeeUser, excludedUser, employeeUser3, employeeUser4],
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

async function main() {
  await new Promise((resolve) => server.listen(PORT, resolve));

  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', headless: true });
  const page = await browser.newPage();
  page.on('pageerror', (err) => console.error('PAGE ERROR:', err.message));
  await page.goto(`http://localhost:${PORT}/`);

  // Ha tang: nap module theo cum, dot 7 (server/public/js/*.js) - test o day drive truc tiep ham
  // module-*.js qua page.evaluate()/click that thay vi luon di qua switchTab() nhu nguoi dung that,
  // nen chu dong nap TOAN BO cum module ngay tu dau (gia lap 1 phien da tung mo het moi tab) -
  // khong doi ket qua test nao (van goi dung ham that).
  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));
  // Ha tang: nap lười KHUNG HTML theo tab (v23.11, core.js::TAB_SECTION_FRAGMENT/loadTabSectionHtml) — mirror dòng trên, cùng lý do (xem _harness.js).
  await page.evaluate(() => Promise.all(Object.keys(typeof TAB_SECTION_FRAGMENT !== 'undefined' ? TAB_SECTION_FRAGMENT : {}).map(k => loadTabSectionHtml(k))));
  await page.evaluate((seed) => {
    window.__alerts = [];
    window.alert = (m) => { window.__alerts.push(String(m)); };
    // showApprovalToast() (core.js, 11/2026) thay alert() chặn thao tác cho kết quả Duyệt/Từ chối — ghi
    // vào CÙNG mảng __alerts để assertion cũ không cần sửa, không thật sự vẽ DOM (không cần cho test này).
    window.showApprovalToast = (m) => { window.__alerts.push(String(m)); };
    window.confirm = () => true;
    Object.assign(DB, seed);
  }, seedDB);

  // ===================== V1 — create registration period from a (simulated) parsed catalog =====================
  await loginAs(page, managerUser);
  const v1 = await page.evaluate(async (catalogItems) => {
    window.__alerts = [];
    switchTab('vpp');
    setVppSubTab('PERIODS');
    document.getElementById('vppNewPeriodName').value = 'Đăng ký Văn phòng phẩm Q3/2026';
    // Ngày ĐỘNG theo "hôm nay" (không hardcode) — vppPeriodIsOpen() (module-vpp.js) so sánh endDate với
    // ngày thật của máy chạy test, hardcode 1 ngày cố định trong quá khứ sẽ khiến kỳ bị coi là ĐÃ HẾT
    // HẠN ngay khi ngày hệ thống vượt qua mốc đó, dù status vẫn 'OPEN' — làm rỗng dropdown "Chọn kỳ đăng
    // ký" ở V2 trở đi mà không phải lỗi nghiệp vụ thật.
    const todayIso = new Date().toISOString().slice(0, 10);
    const endIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    document.getElementById('vppNewPeriodStart').value = todayIso;
    document.getElementById('vppNewPeriodEnd').value = endIso;
    document.getElementById('vppNewPeriodBudget').value = '100.000';
    renderVppDeptHeadcountTable();
    // Ép số nhân sự "Phòng Kinh Doanh" về ĐÚNG 1 (mặc định tự gợi ý 2 — employeeUser + excludedUser đều
    // active lúc này, chưa ai bị loại) để quỹ ngân sách phòng = 100.000đ × 1 = 100.000đ, giữ nguyên đúng
    // ý nghĩa "1 người, 1 mức" của các kịch bản V4/V5 bên dưới dù cơ chế chặn giờ đã đổi sang tính theo
    // TỔNG QUỸ CẢ PHÒNG (không còn theo từng người) — xem kịch bản V10 riêng để kiểm tra ĐÚNG hành vi
    // "quỹ dùng CHUNG giữa nhiều người" với phòng ban khác.
    document.querySelector('#vppDeptHeadcountBody tr[data-vpp-dept="Phòng Kinh Doanh"] .vpp-headcount-input').value = '1';
    // Mô phỏng kết quả đã đọc xong file Excel/CSV danh mục (onVppCatalogFileChange() gán đúng biến này
    // sau khi POST /api/vpp/parse-catalog trả về) — bỏ qua thao tác chọn file thật trong trình duyệt
    // headless, nhưng dùng ĐÚNG hình dạng dữ liệu + đi qua toàn bộ createVppPeriod() thật phía sau.
    vppPendingCatalog = { items: catalogItems, fileUrl: '/uploads/vpp/catalog-test.xlsx', fileName: 'catalog-test.xlsx' };

    // createVppPeriod() đổi tên thành saveVppPeriod() (12/2026, tính năng "Sửa Kỳ" — hàm giờ rẽ nhánh
    // create/update theo vppEditingPeriodId, mặc định null = tạo mới, khớp đúng hành vi cũ ở đây).
    await saveVppPeriod();
    return {
      alerts: window.__alerts.slice(),
      count: DB.vppPeriods.length,
      saved: DB.vppPeriods[0]
    };
  }, CATALOG_ITEMS);

  record(
    'VPP: create a registration period from a parsed catalog (Mã hàng/Xuất xứ/Quy cách/Đơn giá preserved)',
    v1.count === 1 && v1.saved.status === 'OPEN' && v1.saved.catalogItems.length === 3 &&
    v1.saved.catalogItems[1].code === 'VPP002' && v1.saved.catalogItems[1].origin === 'Việt Nam' &&
    v1.saved.catalogItems[1].spec === '70gsm' && v1.saved.catalogItems[1].price === 65000 &&
    v1.saved.perPersonBudget === 100000,
    `alerts=${JSON.stringify(v1.alerts)} saved=${JSON.stringify(v1.saved && { status: v1.saved.status, n: v1.saved.catalogItems.length, budget: v1.saved.perPersonBudget })}`
  );
  record(
    // TỪ v22.8: chế độ mặc định "Toàn công ty" (setVppRateMode('DEFAULT'), KHÔNG đụng tới ở test này)
    // không còn ghi đè deptBudgetRates cho từng phòng nữa (khác hành vi cũ trước v22.8, nơi mỗi dòng
    // trong bảng tự pre-fill sẵn = mức mặc định nên MỌI phòng đều có 1 entry giống hệt perPersonBudget)
    // — deptBudgetRates giờ CHỈ có entry khi admin chủ động dùng chế độ "Áp mức khác theo nhóm phòng
    // ban" (xem kịch bản VPP-pool/V10 riêng). deptHeadcounts vẫn lưu như cũ.
    'VPP: deptHeadcounts được lưu đúng, deptBudgetRates RỖNG ở chế độ mặc định "Toàn công ty" (TỪ v22.8)',
    v1.saved.deptHeadcounts?.['Phòng Kinh Doanh'] === 1 && Object.keys(v1.saved.deptBudgetRates || {}).length === 0 && v1.saved.perPersonBudget === 100000,
    `deptHeadcounts=${JSON.stringify(v1.saved.deptHeadcounts)} deptBudgetRates=${JSON.stringify(v1.saved.deptBudgetRates)}`
  );

  // ===================== V2 — employee creates a DRAFT registration (happy path) =====================
  await loginAs(page, employeeUser);
  const periodId = v1.saved.id;
  const v2 = await page.evaluate(async (periodId) => {
    window.__alerts = [];
    switchTab('vpp');
    // setVppSubTab('REGISTER') PHẢI gọi tường minh — switchTab('vpp') KHÔNG tự chuyển sang subtab
    // "Đăng Ký" (xem core-approvalhub.js: case 'vpp' luôn gọi CẢ 2 lệnh riêng biệt). Thiếu dòng này,
    // #vppRegPeriodSelect vẫn ở HTML tĩnh ban đầu (chỉ có option rỗng) — gán .value=periodId cho 1
    // <select> không có <option> khớp sẽ bị trình duyệt ÂM THẦM bỏ qua (giữ nguyên rỗng), khiến
    // onVppRegPeriodChange() đọc lại periodId=0 và return sớm mà không render #vppItemQty_0.
    setVppSubTab('REGISTER');
    document.getElementById('vppRegPeriodSelect').value = String(periodId);
    onVppRegPeriodChange();
    document.getElementById('vppItemQty_0').value = '3'; // Bút bi x3 = 15.000đ
    updateVppRegTotalDisplay();
    await saveVppRegDraft();
    return {
      alerts: window.__alerts.slice(),
      count: DB.vppRegistrations.length,
      saved: DB.vppRegistrations[0],
      draftIdSetOnForm: vppFormDraftId
    };
  }, periodId);

  record(
    'VPP: employee saves a DRAFT registration (Nháp) selecting items from the period catalog',
    v2.count === 1 && v2.saved.status === 'DRAFT' && v2.saved.items.length === 1 &&
    v2.saved.items[0].name === 'Bút bi Thiên Long' && v2.saved.items[0].qty === 3 &&
    v2.draftIdSetOnForm === v2.saved.id,
    `alerts=${JSON.stringify(v2.alerts)} saved=${JSON.stringify(v2.saved)}`
  );

  // ===================== V3 — employee edits the DRAFT (Sửa) before submitting =====================
  const v3 = await page.evaluate(async () => {
    window.__alerts = [];
    document.getElementById('vppItemQty_0').value = '5';  // Bút bi x5 = 25.000đ
    document.getElementById('vppItemQty_1').value = '1';  // + Giấy A4 x1 = 65.000đ  => tổng 90.000đ
    updateVppRegTotalDisplay();
    await saveVppRegDraft();
    return { alerts: window.__alerts.slice(), saved: DB.vppRegistrations[0] };
  });

  record(
    'VPP: employee edits the draft (Sửa) — item list and total update in place, still DRAFT',
    v3.saved.status === 'DRAFT' && v3.saved.items.length === 2 &&
    v3.saved.items.find((i) => i.name === 'Bút bi Thiên Long').qty === 5 &&
    v3.saved.items.find((i) => i.name === 'Giấy A4').qty === 1,
    `alerts=${JSON.stringify(v3.alerts)} items=${JSON.stringify(v3.saved.items)}`
  );

  // ===================== V4 — validation: submitting an over-budget draft is rejected =====================
  const v4 = await page.evaluate(async (regId) => {
    window.__alerts = [];
    document.getElementById('vppItemQty_1').value = '2'; // Giấy A4 x2 = 130.000đ (vượt quỹ phòng 100.000đ — headcount=1)
    updateVppRegTotalDisplay();
    await saveVppRegDraft();
    const beforeStatus = DB.vppRegistrations.find((r) => r.id === regId).status;
    await submitVppRegDraftAction(regId, true); // kiểm tra ngân sách chặn NGAY (fetch dept-budget-status + so sánh), không mở modal xác nhận
    return { alerts: window.__alerts.slice(), status: DB.vppRegistrations.find((r) => r.id === regId).status, beforeStatus };
  }, v2.saved.id);

  record(
    'VPP: submitting a draft over the DEPARTMENT budget pool is rejected before entering the approval flow',
    v4.alerts.some((a) => a.includes('Ngân sách phòng') && a.includes('không đủ')) && v4.status === 'DRAFT' && v4.status === v4.beforeStatus,
    `alerts=${JSON.stringify(v4.alerts)} status=${v4.status}`
  );

  // ===================== V5 — reduce back within budget and submit successfully (DRAFT -> PENDING) =====
  const v5 = await page.evaluate(async (regId) => {
    window.__alerts = [];
    document.getElementById('vppItemQty_1').value = '1'; // trở lại trong quỹ phòng (90.000đ)
    updateVppRegTotalDisplay();
    await saveVppRegDraft();
    // "Gửi phê duyệt" đi qua showConfirmModal() nội bộ — gọi hàm khởi tạo xác nhận rồi chạy trực tiếp
    // hành động đã được gắn vào _pendingConfirmAction (đúng closure thật, không tự soạn lại logic gửi).
    await submitVppRegDraftAction(regId, true);
    if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
    const item = DB.vppRegistrations.find((r) => r.id === regId);
    return { alerts: window.__alerts.slice(), status: item.status, currentStep: item.currentStep };
  }, v2.saved.id);

  record(
    'VPP: submitting a within-budget draft moves it to PENDING at approval step 1',
    v5.status === 'PENDING' && v5.currentStep === 1,
    `status=${v5.status} step=${v5.currentStep} alerts=${JSON.stringify(v5.alerts)}`
  );

  // ===================== V6 — approver requests more info ("Yêu Cầu Bổ Sung") =====================
  await loginAs(page, managerUser);
  const v6 = await page.evaluate(async (regId) => {
    window.__alerts = [];
    switchTab('vpp');
    openVppRegModal(regId);
    document.getElementById('txtVppRegComment').value = 'Vui lòng bổ sung lý do cần thêm Giấy A4.';
    const item = DB.vppRegistrations.find((r) => r.id === regId);
    const canApproveBefore = canApproveStep(currentUser, (DB.vppDeptWorkflows[item.dept] || {}).approvers?.[item.currentStep] || [], item.history, item.currentStep);
    await processVppReg('REQUEST_CHANGES');
    const updated = DB.vppRegistrations.find((r) => r.id === regId);
    return {
      alerts: window.__alerts.slice(), canApproveBefore,
      status: updated.status, currentStep: updated.currentStep,
      lastHistoryAction: updated.history[updated.history.length - 1].action,
      lastHistoryComment: updated.history[updated.history.length - 1].comment
    };
  }, v2.saved.id);

  record(
    'VPP: approver can "Yêu Cầu Bổ Sung" — registration returns to DRAFT for the employee to fix',
    v6.canApproveBefore === true && v6.status === 'DRAFT' && v6.currentStep === 0 &&
    v6.lastHistoryAction === 'REQUEST_CHANGES' && v6.lastHistoryComment.includes('bổ sung'),
    `status=${v6.status} step=${v6.currentStep} lastAction=${v6.lastHistoryAction} alerts=${JSON.stringify(v6.alerts)}`
  );

  // ===================== V7 — employee resubmits, approver then fully APPROVES (state transition) =====
  await loginAs(page, employeeUser);
  const v7resubmit = await page.evaluate(async (regId) => {
    window.__alerts = [];
    await submitVppRegDraftAction(regId, false);
    if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
    const item = DB.vppRegistrations.find((r) => r.id === regId);
    return { alerts: window.__alerts.slice(), status: item.status };
  }, v2.saved.id);
  record(
    'VPP: employee resubmits after addressing the request — back to PENDING',
    v7resubmit.status === 'PENDING',
    `status=${v7resubmit.status} alerts=${JSON.stringify(v7resubmit.alerts)}`
  );

  await loginAs(page, managerUser);
  const v7approve = await page.evaluate(async (regId) => {
    window.__alerts = [];
    openVppRegModal(regId);
    document.getElementById('txtVppRegComment').value = 'Đồng ý, đã đủ căn cứ.';
    await processVppReg('APPROVE');
    const item = DB.vppRegistrations.find((r) => r.id === regId);
    return { alerts: window.__alerts.slice(), status: item.status };
  }, v2.saved.id);

  record(
    'VPP: approver APPROVEs the resubmitted registration — workflow completes (PENDING -> APPROVED)',
    v7approve.status === 'APPROVED' && v7approve.alerts.some((a) => a.includes('Phê duyệt') || a.includes('phê duyệt')),
    `status=${v7approve.status} alerts=${JSON.stringify(v7approve.alerts)}`
  );

  // ===================== V9 — "Nhóm Không Cấp Văn Phòng Phẩm" (vppExcludedJobTitles, flat list) =====
  // Dept headcount BEFORE any exclusion — both employeeUser and excludedUser are active in "Phòng Kinh
  // Doanh" at this point, neither jobTitle excluded yet.
  const v9headcountBefore = await page.evaluate(() => vppActiveHeadcountForDept('Phòng Kinh Doanh'));
  record('VPP-exclude: dept headcount counts BOTH users before any job title is excluded',
    v9headcountBefore === 2, `headcount=${v9headcountBefore}`);

  // Admin (khối 17 cây phân quyền) adds "Bảo vệ" to the flat exclusion list via the EXACT ô
  // chọn-nhiều-thật (renderMultiSelectDropdown(), core.js) the real UI wires up — gõ tìm, bấm chọn
  // đúng 1 gợi ý đang hiển thị (KHÔNG còn picker+datalist+nút "Thêm" riêng như trước).
  await loginAs(page, managerUser);
  const v9admin = await page.evaluate(async () => {
    window.__alerts = [];
    switchTab('system'); setSystemSubTab('ADMIN');
    renderVppExcludedJobTitlesWidget();
    const container = document.getElementById('vppExcludedJobTitlesMultiSelect');
    const search = container.querySelector('[data-pms-search]');
    search.value = 'Bảo vệ';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const match = [...container.querySelectorAll('[data-pms-dropdown] div[data-op="gmsAdd"]')].find((el) => el.textContent.trim() === 'Bảo vệ');
    if (match) match.click();
    await saveVppExcludedJobTitles();
    return { alerts: window.__alerts.slice(), selectedAfterSave: getMultiSelectValues('vppExcludedJobTitlesMultiSelect'), dbAfterSave: [...DB.vppExcludedJobTitles] };
  });
  record('VPP-exclude: admin adds "Bảo vệ" to the flat list and Lưu persists it (DB + widget selection in sync)',
    v9admin.dbAfterSave.includes('Bảo vệ') && v9admin.selectedAfterSave.includes('Bảo vệ') &&
    v9admin.alerts.some((a) => a.includes('Đã lưu')),
    JSON.stringify(v9admin)
  );
  record('VPP-exclude: save actually reached the (fake) server — persisted server-side too',
    store.vppExcludedJobTitles.includes('Bảo vệ'), JSON.stringify(store.vppExcludedJobTitles));

  // Dept headcount AFTER exclusion — excludedUser ("Bảo vệ") no longer counted, employeeUser still is.
  const v9headcountAfter = await page.evaluate(() => vppActiveHeadcountForDept('Phòng Kinh Doanh'));
  record('VPP-exclude: dept headcount drops by 1 once the job title is excluded',
    v9headcountAfter === 1, `headcount=${v9headcountAfter}`);

  // Client-side gate: excludedUser sees the "not eligible" note and a disabled period picker.
  await loginAs(page, excludedUser);
  const v9clientGate = await page.evaluate((periodId) => {
    switchTab('vpp');
    renderVppRegPeriodOptions();
    return {
      isExcluded: isUserVppExcluded(currentUser),
      selectDisabled: document.getElementById('vppRegPeriodSelect').disabled,
      excludedNoteHidden: document.getElementById('vppRegExcludedNote').classList.contains('hidden'),
    };
  }, periodId);
  record('VPP-exclude: isUserVppExcluded(currentUser) is true for the excluded job title',
    v9clientGate.isExcluded === true, JSON.stringify(v9clientGate));
  record('VPP-exclude: registration period picker is disabled + "not eligible" note shown (client gate)',
    v9clientGate.selectDisabled === true && v9clientGate.excludedNoteHidden === false, JSON.stringify(v9clientGate));

  // Server-side gate: a direct create call (bypassing the disabled UI, as a forged/replayed request
  // would) must ALSO be rejected — this is the real security boundary, not just the UI hint above.
  const v9serverGate = await page.evaluate(async (periodId) => {
    const countBefore = DB.vppRegistrations.length;
    let serverError = null;
    try {
      await callCreateAction('vppRegistrations', {
        code: `DK-VPP-TEST-EXCLUDED-${Date.now()}`, periodId, dept: currentUser.dept,
        items: [{ name: 'Bút bi Thiên Long', qty: 1 }], createdAt: new Date().toLocaleString('vi-VN')
      });
    } catch (err) { serverError = err.message; }
    return { serverError, countBefore, countAfter: DB.vppRegistrations.length };
  }, periodId);
  record('VPP-exclude: server-side create validation ALSO rejects the excluded job title (not just the UI)',
    !!v9serverGate.serverError && v9serverGate.serverError.includes('không thuộc diện được đăng ký') &&
    v9serverGate.countAfter === v9serverGate.countBefore,
    JSON.stringify(v9serverGate)
  );

  // Control: employeeUser (jobTitle "Nhân viên", NOT in the excluded list) is completely unaffected.
  await loginAs(page, employeeUser);
  const v9unaffected = await page.evaluate(() => {
    switchTab('vpp');
    renderVppRegPeriodOptions();
    return {
      isExcluded: isUserVppExcluded(currentUser),
      selectDisabled: document.getElementById('vppRegPeriodSelect').disabled,
    };
  });
  record('VPP-exclude: a DIFFERENT job title (not on the list) is unaffected — not excluded, picker enabled',
    v9unaffected.isExcluded === false && v9unaffected.selectDisabled === false, JSON.stringify(v9unaffected));

  // Removing the job title from the flat list (admin UI) reverses the effect — round-trips cleanly.
  await loginAs(page, managerUser);
  const v9removed = await page.evaluate(async () => {
    window.__alerts = [];
    renderVppExcludedJobTitlesWidget();
    // Bấm nút "×" trên đúng chip "Bảo vệ" (gmsRemove) — mirror thao tác chuột thật, không gọi thẳng hàm nội bộ.
    // LỖI TEST ĐÃ VÁ: data-arg1 không mang đúng "Bảo vệ" nguyên văn — cspArgLiteral() (core.js) CHỦ Ý bọc
    // mọi giá trị chuỗi trong dấu nháy đơn literal ngay trong thuộc tính HTML (VD data-arg1="'Bảo vệ'",
    // 10 ký tự kể cả 2 dấu nháy) để cspCoerceArg() phân biệt được chuỗi với số khi đọc lại lúc dispatch
    // thật — so sánh thẳng getAttribute('data-arg1') === 'Bảo vệ' (không dấu nháy) nên KHÔNG BAO GIỜ khớp,
    // khiến bài test này luôn fail dù hành vi xoá chip thật (qua click thật) vẫn đúng. Tìm theo nội dung
    // hiển thị của chip (đúng cách 1 người dùng thật nhận diện) thay vì đọc thẳng thuộc tính data-argN.
    const chipRemoveBtn = [...document.querySelectorAll('#vppExcludedJobTitlesMultiSelect [data-pms-chips] button[data-op="gmsRemove"]')]
      .find((btn) => btn.closest('span')?.textContent?.includes('Bảo vệ'));
    if (chipRemoveBtn) chipRemoveBtn.click();
    await saveVppExcludedJobTitles();
    return { dbAfterSave: [...DB.vppExcludedJobTitles] };
  });
  record('VPP-exclude: admin removes "Bảo vệ" from the flat list and Lưu persists the removal',
    !v9removed.dbAfterSave.includes('Bảo vệ') && !store.vppExcludedJobTitles.includes('Bảo vệ'),
    JSON.stringify({ v9removed, storeAfter: store.vppExcludedJobTitles })
  );

  // ===================== V8 — validation: registering against a CLOSED period is blocked =====================
  await loginAs(page, managerUser);
  const v8close = await page.evaluate(async (periodId) => {
    window.__alerts = [];
    runVppPeriodAction(periodId, 'close');
    if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
    return { alerts: window.__alerts.slice(), status: DB.vppPeriods.find((p) => p.id === periodId).status };
  }, periodId);
  record('VPP: manager closes the registration period early (Kết Thúc Kỳ)', v8close.status === 'CLOSED', `status=${v8close.status}`);

  await loginAs(page, employeeUser);
  const v8 = await page.evaluate(async (periodId) => {
    window.__alerts = [];
    switchTab('vpp');
    renderVppRegPeriodOptions(); // kỳ đã đóng không còn xuất hiện trong dropdown "Chọn kỳ đăng ký"
    const stillListed = [...document.getElementById('vppRegPeriodSelect').options].some((o) => o.value === String(periodId));
    const countBefore = DB.vppRegistrations.length;
    // Cố tình gọi thẳng callCreateAction (mô phỏng 1 request tự soạn bỏ qua UI đã ẩn kỳ) để xác nhận
    // server CŨNG chặn (không chỉ ẩn dropdown ở client) — đúng khuôn "kiểm tra lại phía server" của app.
    let serverError = null;
    try {
      await callCreateAction('vppRegistrations', {
        code: `DK-VPP-TEST-LATE-${Date.now()}`, periodId, dept: currentUser.dept,
        items: [{ name: 'Bút bi Thiên Long', qty: 1 }], createdAt: new Date().toLocaleString('vi-VN')
      });
    } catch (err) { serverError = err.message; }
    return { stillListed, countBefore, countAfter: DB.vppRegistrations.length, serverError };
  }, periodId);

  record(
    'VPP: a closed period is blocked for new registrations — hidden client-side and rejected server-side',
    v8.stillListed === false && v8.serverError && v8.serverError.includes('đã kết thúc') && v8.countAfter === v8.countBefore,
    `stillListed=${v8.stillListed} serverError=${v8.serverError}`
  );

  // ===================== V10 — DEPARTMENT budget pool SHARED across MULTIPLE employees (TỪ v22.5) =====
  // "Phòng Kỹ Thuật": 2 người (employeeUser3/4), mức/người RIÊNG cho phòng này = 60.000đ (khác mức mặc
  // định 100.000đ dùng cho "Phòng Kinh Doanh" ở trên — kiểm tra yêu cầu 1: mỗi phòng 1 mức khác nhau),
  // headcount = 2 -> quỹ CẢ PHÒNG = 120.000đ. Kiểm tra yêu cầu 2: 1 người ĐƯỢC đăng ký NHIỀU HƠN mức/
  // người (80.000đ > 60.000đ vẫn duyệt được, KHÔNG còn giới hạn riêng từng người) miễn quỹ CẢ PHÒNG còn
  // đủ — nhưng người SAU cùng phòng bị chặn nếu TỔNG CỘNG vượt quỹ chung.
  await loginAs(page, managerUser);
  const v10create = await page.evaluate(async (catalogItems) => {
    window.__alerts = [];
    switchTab('vpp');
    setVppSubTab('PERIODS');
    document.getElementById('vppNewPeriodName').value = 'Đăng ký Văn phòng phẩm Phòng Kỹ Thuật';
    document.getElementById('vppNewPeriodStart').value = '';
    document.getElementById('vppNewPeriodEnd').value = '';
    document.getElementById('vppNewPeriodBudget').value = '100.000'; // mức mặc định — "Phòng Kỹ Thuật" sẽ ghi đè riêng qua Nhóm Mức Riêng ngay dưới
    // TỪ v22.8: mức riêng theo phòng nhập qua "Nhóm mức riêng" (vppRateGroups) thay vì 1 ô/1 dòng trong
    // bảng — setVppRateMode('GROUPS') tự thêm sẵn 1 nhóm rỗng, gán thẳng rate/depts của nhóm đó rồi
    // render lại (mirror đúng những gì onVppRateGroupRateInput()/onChange của renderMultiSelectDropdown()
    // làm khi người dùng gõ/chọn thật).
    setVppRateMode('GROUPS');
    vppRateGroups[0].rate = 60000;
    vppRateGroups[0].depts = ['Phòng Kỹ Thuật'];
    renderVppRateGroupsList();
    renderVppDeptHeadcountTable();
    const row = document.querySelector('#vppDeptHeadcountBody tr[data-vpp-dept="Phòng Kỹ Thuật"]');
    row.querySelector('.vpp-headcount-input').value = '2';
    onVppHeadcountInput(row.querySelector('.vpp-headcount-input'));
    vppPendingCatalog = { items: catalogItems, fileUrl: '/uploads/vpp/catalog-test2.xlsx', fileName: 'catalog-test2.xlsx' };
    await saveVppPeriod();
    return { alerts: window.__alerts.slice(), saved: DB.vppPeriods[0] };
  }, CATALOG_ITEMS);

  record(
    'VPP-pool: Kỳ mới lưu ĐÚNG mức/người RIÊNG cho "Phòng Kỹ Thuật" (60.000đ, khác mức mặc định 100.000đ)',
    v10create.saved.deptHeadcounts?.['Phòng Kỹ Thuật'] === 2 && v10create.saved.deptBudgetRates?.['Phòng Kỹ Thuật'] === 60000,
    `alerts=${JSON.stringify(v10create.alerts)} deptHeadcounts=${JSON.stringify(v10create.saved.deptHeadcounts)} deptBudgetRates=${JSON.stringify(v10create.saved.deptBudgetRates)}`
  );

  const period2Id = v10create.saved.id;

  // employeeUser3 đăng ký 80.000đ (Giấy A4 x1 = 65.000 + Bút bi x3 = 15.000) — VƯỢT mức/người (60.000đ)
  // NHƯNG vẫn PHẢI duyệt được vì quỹ CẢ PHÒNG (120.000đ) còn đủ — đúng yêu cầu "không giới hạn riêng
  // từng người".
  await loginAs(page, employeeUser3);
  const v10user3 = await page.evaluate(async (periodId) => {
    window.__alerts = [];
    switchTab('vpp'); setVppSubTab('REGISTER');
    document.getElementById('vppRegPeriodSelect').value = String(periodId);
    await onVppRegPeriodChange();
    document.getElementById('vppItemQty_0').value = '3'; // Bút bi x3 = 15.000đ
    document.getElementById('vppItemQty_1').value = '1'; // Giấy A4 x1 = 65.000đ => tổng 80.000đ
    updateVppRegTotalDisplay();
    await saveVppRegDraft();
    const regId = vppFormDraftId;
    await submitVppRegDraftAction(regId, true);
    if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
    const item = DB.vppRegistrations.find((r) => r.id === regId);
    return { alerts: window.__alerts.slice(), status: item.status, regId };
  }, period2Id);

  record(
    'VPP-pool: nhân viên 1 đăng ký 80.000đ (VƯỢT mức/người 60.000đ) VẪN được duyệt — quỹ tính theo CẢ PHÒNG, không giới hạn riêng từng người',
    v10user3.status === 'PENDING',
    `alerts=${JSON.stringify(v10user3.alerts)} status=${v10user3.status}`
  );

  // employeeUser4 đăng ký thêm 50.000đ -> 80.000 (đã giữ chỗ) + 50.000 = 130.000đ > quỹ 120.000đ -> BỊ CHẶN.
  await loginAs(page, employeeUser4);
  const v10user4over = await page.evaluate(async (periodId) => {
    window.__alerts = [];
    switchTab('vpp'); setVppSubTab('REGISTER');
    document.getElementById('vppRegPeriodSelect').value = String(periodId);
    await onVppRegPeriodChange();
    document.getElementById('vppItemQty_2').value = '1'; // Kẹp giấy x1 = 15.000đ
    document.getElementById('vppItemQty_1').value = '0'; // (Giấy A4 chưa chọn)
    document.getElementById('vppItemQty_0').value = '7'; // Bút bi x7 = 35.000đ => tổng 50.000đ
    updateVppRegTotalDisplay();
    await saveVppRegDraft();
    const regId = vppFormDraftId;
    await submitVppRegDraftAction(regId, true);
    const item = DB.vppRegistrations.find((r) => r.id === regId);
    return { alerts: window.__alerts.slice(), status: item.status, regId };
  }, period2Id);

  record(
    'VPP-pool: nhân viên 2 đăng ký thêm 50.000đ (80.000 đã giữ chỗ + 50.000 = 130.000 > quỹ 120.000đ) BỊ CHẶN — quỹ dùng CHUNG cả phòng',
    v10user4over.alerts.some((a) => a.includes('Ngân sách phòng') && a.includes('không đủ')) && v10user4over.status === 'DRAFT',
    `alerts=${JSON.stringify(v10user4over.alerts)} status=${v10user4over.status}`
  );

  // Giảm xuống đúng bằng phần quỹ còn lại (120.000 - 80.000 = 40.000đ) -> vừa khít, PHẢI duyệt được.
  const v10user4ok = await page.evaluate(async (regId) => {
    window.__alerts = [];
    document.getElementById('vppItemQty_0').value = '8'; // Bút bi x8 = 40.000đ (đúng bằng phần quỹ còn lại)
    document.getElementById('vppItemQty_1').value = '0';
    document.getElementById('vppItemQty_2').value = '0'; // bỏ Kẹp giấy đã chọn ở lượt trước, tránh cộng dư ngoài ý test
    updateVppRegTotalDisplay();
    await saveVppRegDraft();
    await submitVppRegDraftAction(regId, true);
    if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
    const item = DB.vppRegistrations.find((r) => r.id === regId);
    return { alerts: window.__alerts.slice(), status: item.status };
  }, v10user4over.regId);

  record(
    'VPP-pool: giảm đúng bằng phần quỹ còn lại (40.000đ, vừa khít 120.000đ) thì duyệt được',
    v10user4ok.status === 'PENDING',
    `alerts=${JSON.stringify(v10user4ok.alerts)} status=${v10user4ok.status}`
  );

  // ===================== V11 — UI "Nhóm mức riêng" (TỪ v22.8): 2 nhóm mức khác nhau, mỗi nhóm nhiều
  // phòng ban, loại trừ lẫn nhau (1 phòng chỉ thuộc ĐÚNG 1 nhóm), và reset form về chế độ mặc định. =====
  await loginAs(page, managerUser);
  const v11 = await page.evaluate(() => {
    switchTab('vpp'); setVppSubTab('PERIODS');
    document.getElementById('vppNewPeriodBudget').value = '100.000';
    setVppRateMode('GROUPS'); // tự thêm sẵn Nhóm #1 rỗng
    const group1 = vppRateGroups[0];
    group1.rate = 150000;
    group1.depts = ['Phòng Kinh Doanh', 'Phòng Hành Chính'];
    renderVppRateGroupsList();
    addVppRateGroup(); // Nhóm #2
    const group2 = vppRateGroups[1];
    group2.rate = 60000;
    group2.depts = ['Phòng Kỹ Thuật'];
    renderVppRateGroupsList();
    renderVppDeptHeadcountTable();

    // Danh sách tìm-chọn của Nhóm #1 KHÔNG còn hiện "Phòng Kỹ Thuật" (đã thuộc Nhóm #2) — kiểm tra
    // đúng cơ chế loại trừ NGAY LÚC dựng dropdown (vppRateGroupAssignedDepts()), không cần validate sau.
    const group1AvailableDepts = [...document.getElementById(`vppRateGroupDeptSelect_${group1.id}`)._gmsItems].map(it => it.value);
    const rates = collectVppDeptBudgetRates();
    const headcounts = collectVppDeptHeadcounts();

    // Xoá Nhóm #2 -> "Phòng Kỹ Thuật" rơi về mức mặc định (100.000), không còn trong rates{}.
    removeVppRateGroup(group2.id);
    const ratesAfterRemove = collectVppDeptBudgetRates();

    // "↺ Làm Mới" (resetVppNewPeriodForm) phải đưa hẳn về chế độ mặc định, xoá sạch nhóm.
    resetVppNewPeriodForm();
    const modeAfterReset = vppRateMode;
    const groupsAfterReset = vppRateGroups.length;
    const groupsWrapHiddenAfterReset = document.getElementById('vppRateGroupsWrap').classList.contains('hidden');

    return { group1AvailableDepts, rates, headcounts, ratesAfterRemove, modeAfterReset, groupsAfterReset, groupsWrapHiddenAfterReset };
  });

  record(
    'VPP-groups: Nhóm #1 KHÔNG tìm-chọn được "Phòng Kỹ Thuật" (đã thuộc Nhóm #2) — mỗi phòng chỉ 1 nhóm',
    !v11.group1AvailableDepts.includes('Phòng Kỹ Thuật'),
    `group1AvailableDepts=${JSON.stringify(v11.group1AvailableDepts)}`
  );
  record(
    'VPP-groups: collectVppDeptBudgetRates() "xoè" ĐÚNG cả 2 nhóm (5 phòng, 2 mức khác nhau)',
    v11.rates['Phòng Kinh Doanh'] === 150000 && v11.rates['Phòng Hành Chính'] === 150000 && v11.rates['Phòng Kỹ Thuật'] === 60000,
    `rates=${JSON.stringify(v11.rates)}`
  );
  record(
    'VPP-groups: collectVppDeptHeadcounts() không bị ảnh hưởng bởi việc đổi chế độ mức tiền',
    v11.headcounts['Phòng Kinh Doanh'] > 0,
    `headcounts=${JSON.stringify(v11.headcounts)}`
  );
  record(
    'VPP-groups: Xoá Nhóm #2 -> "Phòng Kỹ Thuật" KHÔNG còn trong deptBudgetRates (rơi về mức mặc định)',
    !('Phòng Kỹ Thuật' in v11.ratesAfterRemove) && v11.ratesAfterRemove['Phòng Kinh Doanh'] === 150000,
    `ratesAfterRemove=${JSON.stringify(v11.ratesAfterRemove)}`
  );
  record(
    'VPP-groups: "↺ Làm Mới" đưa hẳn về chế độ "Toàn công ty" (DEFAULT), xoá sạch mọi nhóm đã tạo',
    v11.modeAfterReset === 'DEFAULT' && v11.groupsAfterReset === 0 && v11.groupsWrapHiddenAfterReset === true,
    `modeAfterReset=${v11.modeAfterReset} groupsAfterReset=${v11.groupsAfterReset} groupsWrapHidden=${v11.groupsWrapHiddenAfterReset}`
  );

  // ===================== V12 — bug thật (12/2026, "Biển tên cài mặt cười" mất giá sau sửa kỳ + thêm
  // mặt hàng mới): file catalog còn mặt hàng không đọc được giá (price null) phải (1) hiện cảnh báo rõ
  // ở DOM NGAY khi xem trước, và (2) saveVppPeriod() phải hỏi xác nhận (confirm) trước khi lưu — Hủy thì
  // CHẶN lưu hẳn, không tạo kỳ mới; xác nhận thì vẫn lưu (admin đã biết và chủ động chấp nhận rủi ro). =====
  await loginAs(page, managerUser);
  const v12 = await page.evaluate(async () => {
    switchTab('vpp'); setVppSubTab('PERIODS');
    resetVppNewPeriodForm();
    document.getElementById('vppNewPeriodName').value = 'Đăng ký VPP — kiểm tra cảnh báo thiếu giá';
    document.getElementById('vppNewPeriodStart').value = new Date().toISOString().slice(0, 10);
    const itemsWithMissingPrice = [
      { code: 'VPP001', name: 'Bút bi Thiên Long', origin: 'Việt Nam', unit: 'Cây', spec: 'Mực xanh', price: 5000 },
      { code: '3002272047', name: 'Biển tên cài mặt cười', origin: '', unit: 'Cái', spec: '', price: null }
    ];
    vppPendingCatalog = { items: itemsWithMissingPrice, fileUrl: '/uploads/vpp/catalog-missing-price.xlsx', fileName: 'catalog-missing-price.xlsx' };
    renderVppCatalogMissingPriceWarning(itemsWithMissingPrice);
    const warnEl = document.getElementById('vppCatalogMissingPriceWarning');
    const warningShown = !warnEl.classList.contains('hidden');
    const warningText = warnEl.innerText;

    // Nhánh HỦY xác nhận -> PHẢI chặn lưu hẳn, không gọi API tạo kỳ, không thêm vào DB.vppPeriods.
    const countBefore = DB.vppPeriods.length;
    const confirmCalls = [];
    window.confirm = (msg) => { confirmCalls.push(msg); return false; };
    await saveVppPeriod();
    const countAfterCancel = DB.vppPeriods.length;

    // Nhánh XÁC NHẬN tiếp tục -> vẫn lưu được, mặt hàng thiếu giá lưu với price null (không tự chế giá giả).
    window.confirm = (msg) => { confirmCalls.push(msg); return true; };
    await saveVppPeriod();
    const countAfterConfirm = DB.vppPeriods.length;
    const saved = DB.vppPeriods[0];

    return { warningShown, warningText, countBefore, countAfterCancel, countAfterConfirm, confirmCallCount: confirmCalls.length, confirmMsg: confirmCalls[0] || '', saved };
  });

  record(
    'VPP-missing-price: xem trước danh mục hiện cảnh báo RÕ liệt kê đúng mặt hàng không đọc được giá',
    v12.warningShown && v12.warningText.includes('Biển tên cài mặt cười') && v12.warningText.includes('1 mặt hàng'),
    `warningShown=${v12.warningShown} warningText=${v12.warningText}`
  );
  record(
    'VPP-missing-price: saveVppPeriod() PHẢI hỏi xác nhận (confirm) khi còn mặt hàng thiếu giá',
    v12.confirmCallCount === 2 && v12.confirmMsg.includes('Biển tên cài mặt cười') && v12.confirmMsg.includes('1 mặt hàng'),
    `confirmCallCount=${v12.confirmCallCount} confirmMsg=${v12.confirmMsg}`
  );
  record(
    'VPP-missing-price: Hủy xác nhận -> CHẶN lưu hẳn, không tạo kỳ mới nào',
    v12.countAfterCancel === v12.countBefore,
    `countBefore=${v12.countBefore} countAfterCancel=${v12.countAfterCancel}`
  );
  record(
    'VPP-missing-price: Xác nhận tiếp tục -> vẫn lưu được, mặt hàng thiếu giá giữ price=null (không tự chế giá giả)',
    v12.countAfterConfirm === v12.countBefore + 1 && v12.saved.catalogItems.find(it => it.name === 'Biển tên cài mặt cười').price === null,
    `countAfterConfirm=${v12.countAfterConfirm} saved=${JSON.stringify(v12.saved && v12.saved.catalogItems)}`
  );

  await browser.close();
  server.close();

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exitCode = 1;
});
