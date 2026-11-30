// tests/test-vpp-note-column-registration-flow.js — Regression riêng cho khoảng trống người dùng báo cáo
// thật (12/2026, bản 31.72 đã deploy): "Ghi Chú" của danh mục VPP (thêm ở lib/vppCatalog.js +
// lib/vppExport.js + preview upload ADMIN trước đó) CHƯA từng lan tới các màn người dùng/người duyệt
// thực sự thấy — kiểm tra ĐẦY ĐỦ cả chuỗi: bảng chọn mặt hàng lúc đăng ký (#vppRegItemsTableBody) ->
// snapshot lưu vào hồ sơ đăng ký thật (validateRegistrationItems(), lib/vppCatalog.js) -> modal xử lý
// phê duyệt (#vppRegModalItems, openVppRegModal()) -> phiếu phê duyệt in/tải (buildVppRegistrationApprovalSlipHTML()).
//
// Cùng khuôn/hạ tầng với tests/test-vpp.js (xem chú thích đầy đủ ở đó): server http.createServer giả lập
// chỉ các route /api/create|records|workflow cần dùng, nhưng gọi THẬT lib/createValidation.js,
// lib/recordActions.js, lib/workflowEngine.js — chỉ lớp lưu trữ SQL Server bị thay bằng mảng trong nhớ.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { validateAndPrepareCreate } = require('../lib/createValidation');
const recordActions = require('../lib/recordActions');
const { applyWorkflowAction } = require('../lib/workflowEngine');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PORT = 8974;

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
    // Không hạn chế ngân sách ở test này (tập trung vào Ghi Chú, không phải ngân sách) — trả về "dư dả".
    return sendJson(res, 200, { dept: activeServerUser.dept, rate: 0, headcount: 0, totalBudget: 0, used: 0, remaining: 0 });
  }

  sendJson(res, 200, {});
});

// ===================== Fixtures =====================
const managerUser = {
  username: 'qlvpp_note', name: 'Vũ Quản Lý VPP', dept: 'Phòng Hành Chính', role: 'STAFF',
  phone: '0966660001', email: 'qlvpp_note@company.com', jobTitle: 'Trưởng phòng Hành Chính',
  active: true, perms: { vppManage: true }
};
const employeeUser = {
  username: 'nv_note1', name: 'Hoàng Thị Ghi Chú', dept: 'Phòng Kinh Doanh', role: 'STAFF',
  phone: '0977770001', email: 'nv_note1@company.com', jobTitle: 'Nhân viên',
  active: true, perms: { vppRegisterCreate: true }
};

vppDeptWorkflows[employeeUser.dept] = { workflowId: 'WF_1STEP', approvers: { 1: [managerUser.username] } };

// Mặt hàng CÓ Ghi Chú — đúng bug người dùng báo cáo thật (ảnh màn hình sản xuất, bản 31.72): cột Ghi
// Chú có trong danh mục upload nhưng không hiện ở bảng đăng ký của nhân viên.
const CATALOG_ITEMS = [
  { code: 'VPP901', name: 'Bút bi Note Test', origin: 'Việt Nam', unit: 'Cây', spec: 'Mực xanh', price: 5000, note: 'Chỉ cấp cho khối Kinh Doanh' },
  { code: 'VPP902', name: 'Giấy A4 Note Test', origin: 'Việt Nam', unit: 'Ram', spec: '70gsm', price: 65000, note: '' } // không có note — phải hiện rỗng, không lỗi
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

  // ===================== 1 — tạo kỳ đăng ký từ danh mục có Ghi Chú =====================
  await loginAs(page, managerUser);
  const v1 = await page.evaluate(async (catalogItems) => {
    window.__alerts = [];
    switchTab('vpp');
    setVppSubTab('PERIODS');
    document.getElementById('vppNewPeriodName').value = 'Đăng ký VPP — kiểm tra Ghi Chú';
    const todayIso = new Date().toISOString().slice(0, 10);
    const endIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    document.getElementById('vppNewPeriodStart').value = todayIso;
    document.getElementById('vppNewPeriodEnd').value = endIso;
    document.getElementById('vppNewPeriodBudget').value = '0'; // không giới hạn ngân sách — test này tập trung Ghi Chú
    renderVppDeptHeadcountTable();
    vppPendingCatalog = { items: catalogItems, fileUrl: '/uploads/vpp/catalog-note-test.xlsx', fileName: 'catalog-note-test.xlsx' };
    await saveVppPeriod();
    return { alerts: window.__alerts.slice(), count: DB.vppPeriods.length, saved: DB.vppPeriods[0] };
  }, CATALOG_ITEMS);

  record(
    'VPP Ghi Chú: tạo kỳ với danh mục có note — note được lưu đúng ở period.catalogItems',
    v1.count === 1 && v1.saved.catalogItems.length === 2 &&
    v1.saved.catalogItems[0].note === 'Chỉ cấp cho khối Kinh Doanh' && v1.saved.catalogItems[1].note === '',
    `alerts=${JSON.stringify(v1.alerts)} catalogItems=${JSON.stringify(v1.saved?.catalogItems)}`
  );

  // ===================== 2 — bảng chọn mặt hàng lúc đăng ký: cột Ghi Chú ĐÃ dời XUỐNG CUỐI (sau Số
  // Lượng) và là Ô NHẬP TỰ DO của người đăng ký (không còn ô text tĩnh) — 12/2026, theo yêu cầu người
  // dùng kèm ảnh chụp: "cho cột ghi chú đứng cuối sau cột số lượng và đảm bảo người đăng ký vpp phải ghi
  // được vào đây khi đk vpp giống cột số lượng" =====
  await loginAs(page, employeeUser);
  const periodId = v1.saved.id;
  const v2 = await page.evaluate(async (periodId) => {
    switchTab('vpp');
    setVppSubTab('REGISTER');
    document.getElementById('vppRegPeriodSelect').value = String(periodId);
    await onVppRegPeriodChange();
    const theadThs = [...document.querySelectorAll('#vppRegItemsWrap thead th')].map(th => th.textContent.trim());
    const rows = [...document.querySelectorAll('#vppRegItemsTableBody tr')];
    // Cột Ghi Chú giờ là <input id="vppItemNote_N"> NẰM SAU input Số Lượng (<input id="vppItemQty_N">)
    // trong CÙNG 1 dòng — đọc đúng theo id thay vì theo thứ tự <td> text như trước.
    const noteInputVals = rows.map((_, idx) => document.getElementById(`vppItemNote_${idx}`)?.value);
    const noteIsEditable = rows.map((_, idx) => {
      const inp = document.getElementById(`vppItemNote_${idx}`);
      return !!inp && inp.tagName === 'INPUT' && inp.type === 'text' && !inp.disabled && !inp.readOnly;
    });
    return { theadThs, rowCount: rows.length, noteInputVals, noteIsEditable };
  }, periodId);

  record(
    'VPP Ghi Chú: thead hiện cột "Ghi Chú" NGAY SAU "Số Lượng" (cuối cùng), khớp đúng vị trí người dùng yêu cầu',
    v2.theadThs[v2.theadThs.length - 1] === 'Ghi Chú' && v2.theadThs[v2.theadThs.length - 2] === 'Số Lượng',
    `theadThs=${JSON.stringify(v2.theadThs)}`
  );
  record(
    'VPP Ghi Chú: ô Ghi Chú của mỗi dòng LÀ Ô NHẬP TỰ DO (input text, không disabled/readonly) — người đăng ký ghi được, giống ô Số Lượng',
    v2.rowCount === 2 && v2.noteIsEditable.every(Boolean),
    `rowCount=${v2.rowCount} noteIsEditable=${JSON.stringify(v2.noteIsEditable)}`
  );
  record(
    'VPP Ghi Chú: ô Ghi Chú PREFILL sẵn đúng ghi chú mặc định của danh mục (nếu admin có khai) làm giá trị khởi điểm',
    v2.noteInputVals[0] === 'Chỉ cấp cho khối Kinh Doanh' && v2.noteInputVals[1] === '',
    `noteInputVals=${JSON.stringify(v2.noteInputVals)}`
  );

  // ===================== 3 — gửi đăng ký chọn cả 2 mặt hàng, SỬA TAY ghi chú 1 mặt hàng (mô phỏng người
  // đăng ký tự gõ ghi chú riêng), note phải SNAPSHOT ĐÚNG GIÁ TRỊ ĐÃ SỬA (không phải ghi chú gốc của
  // danh mục) vào hồ sơ đã gửi =====
  const GHI_CHU_NGUOI_DANG_KY = 'Dùng gấp cho sự kiện cuối tháng, xin ưu tiên cấp sớm.';
  const v3 = await page.evaluate(async (customNote) => {
    window.__alerts = [];
    document.getElementById('vppItemQty_0').value = '2'; // Bút bi Note Test x2
    document.getElementById('vppItemNote_0').value = customNote; // Người đăng ký TỰ SỬA đè lên ghi chú mặc định của danh mục
    document.getElementById('vppItemQty_1').value = '1'; // Giấy A4 Note Test x1 (không gõ gì thêm -> giữ nguyên rỗng)
    updateVppRegTotalDisplay();
    await saveVppRegDraft();
    const regId = DB.vppRegistrations[0].id;
    await submitVppRegDraftAction(regId, true);
    if (typeof _pendingConfirmAction === 'function') await _pendingConfirmAction();
    const item = DB.vppRegistrations.find(r => r.id === regId);
    return { alerts: window.__alerts.slice(), regId, status: item.status, items: item.items };
  }, GHI_CHU_NGUOI_DANG_KY);

  record(
    'VPP Ghi Chú: submitVppRegistration() snapshot ĐÚNG ghi chú NGƯỜI ĐĂNG KÝ ĐÃ TỰ SỬA (không phải ghi chú gốc của danh mục) vào items[] của hồ sơ đã gửi',
    v3.status === 'PENDING' && v3.items.length === 2 &&
    v3.items.find(it => it.name === 'Bút bi Note Test')?.note === GHI_CHU_NGUOI_DANG_KY &&
    v3.items.find(it => it.name === 'Giấy A4 Note Test')?.note === '',
    `status=${v3.status} items=${JSON.stringify(v3.items)} alerts=${JSON.stringify(v3.alerts)}`
  );

  // ===================== 4 — modal xử lý phê duyệt (#vppRegModalItems) phải hiện đúng cột Ghi chú + không lệch cột tổng =====
  await loginAs(page, managerUser);
  const v4 = await page.evaluate(async (regId) => {
    switchTab('vpp');
    openVppRegModal(regId);
    const theadThs = [...document.querySelectorAll('#vppRegModalItems thead th')].map(th => th.textContent.trim());
    const rows = [...document.querySelectorAll('#vppRegModalItems tbody tr')];
    const noteCol = rows.map(tr => [...tr.querySelectorAll('td')].pop().textContent.trim());
    // Đếm số CỘT THỰC của tfoot theo colspan (không phải số thẻ <td>) — ô "Tổng cộng" dùng colspan="5"
    // để gộp 5 cột đầu, nên số thẻ <td> luôn ít hơn số cột thật; so khớp phải theo tổng colspan.
    const tfootColSpan = [...document.querySelectorAll('#vppRegModalItems tfoot tr td')]
      .reduce((sum, td) => sum + (Number(td.getAttribute('colspan')) || 1), 0);
    return { theadThs, noteCol, tfootColSpan, theadCount: theadThs.length };
  }, v3.regId);

  record(
    'VPP Ghi Chú: modal xử lý phê duyệt (#vppRegModalItems) có cột "Ghi chú" trong thead và đúng giá trị NGƯỜI ĐĂNG KÝ ĐÃ TỰ SỬA (không phải ghi chú gốc danh mục) từng dòng',
    v4.theadThs.includes('Ghi chú') && v4.noteCol[0] === GHI_CHU_NGUOI_DANG_KY && v4.noteCol[1] === '',
    `thead=${JSON.stringify(v4.theadThs)} noteCol=${JSON.stringify(v4.noteCol)}`
  );
  record(
    'VPP Ghi Chú: thêm cột Ghi chú KHÔNG làm lệch số cột dòng "Tổng cộng" (tfoot, tính theo colspan) so với thead',
    v4.tfootColSpan === v4.theadCount,
    `tfootColSpan=${v4.tfootColSpan} theadCount=${v4.theadCount}`
  );

  // ===================== 5 — phê duyệt xong, phiếu phê duyệt in/tải phải hiện đúng cột Ghi chú =====
  const v5 = await page.evaluate(async (regId) => {
    window.__alerts = [];
    document.getElementById('txtVppRegComment').value = 'Đồng ý.';
    await processVppReg('APPROVE');
    const item = DB.vppRegistrations.find(r => r.id === regId);
    const html = buildVppRegistrationApprovalSlipHTML(item);
    return { alerts: window.__alerts.slice(), status: item.status, html };
  }, v3.regId);

  record(
    'VPP Ghi Chú: phê duyệt hoàn tất (PENDING -> APPROVED)',
    v5.status === 'APPROVED',
    `status=${v5.status} alerts=${JSON.stringify(v5.alerts)}`
  );
  record(
    'VPP Ghi Chú: phiếu phê duyệt in/tải (buildVppRegistrationApprovalSlipHTML) có cột "Ghi chú" trong <thead> và đúng giá trị NGƯỜI ĐĂNG KÝ ĐÃ TỰ SỬA trong <tbody>',
    v5.html.includes('<th>Ghi chú</th>') && v5.html.includes(GHI_CHU_NGUOI_DANG_KY),
    `html chứa Ghi chú thead? ${v5.html.includes('<th>Ghi chú</th>')} chứa note đã sửa? ${v5.html.includes(GHI_CHU_NGUOI_DANG_KY)}`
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
