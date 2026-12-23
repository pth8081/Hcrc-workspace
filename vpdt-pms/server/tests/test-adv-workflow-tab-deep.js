// tests/test-adv-workflow-tab-deep.js — Test nghiệp vụ CHUYÊN SÂU cho toàn bộ 4 sub-tab của
// "🔀 Nghiệp Vụ Nâng Cao" (Hệ Thống, từ v23.65, đổi tên "Quy Trình Hỗn Hợp" -> "🏬 Quy Trình Đặt Hàng
// Siêu Thị" ở v23.66) SAU khi dời 3 khối cấu hình chung ra khỏi cây phân quyền cá nhân. Khác các bài
// test điều hướng/CSP đã có (chỉ click qua rồi kiểm tra section hiện ra) — bài này THAO TÁC THẬT qua UI
// (gõ, chọn, bấm) cho từng nghiệp vụ và xác nhận DỮ LIỆU đổi đúng, không chỉ DOM hiện đúng:
//
//   A) 🏬 Quy Trình Đặt Hàng Siêu Thị (MIXED) — thêm dòng chức danh, thêm dòng người cụ thể (có siêu thị
//      ngoại lệ), xoá dòng, rồi chạy applyWorkflowAction() THẬT trên 1 đơn hàng để xác nhận người vừa
//      cấu hình qua UI thực sự duyệt được.
//   B) ⚡ Áp Dụng Nhanh (QUICKAPPLY) — tạo cấu hình, xem trước tác động, áp dụng thật (xác nhận
//      DB.deptWorkflows được điền đúng phòng ban còn thiếu), sửa cấu hình, xoá cấu hình.
//   C) 🖋️ Nhóm Phê Duyệt Trình/HĐ (GROUPS) — thêm/đổi tên/gán thành viên/xoá nhóm phê duyệt Văn Bản
//      Trình LẪN Hợp Đồng, thêm/xoá Cấp Phê Duyệt Cuối Cùng, xác nhận getSubmissionApprovalLayers() ở
//      core.js phản ánh đúng ngay sau khi lưu qua UI (không chỉ DB thô).
//   D) 🧩 Nhóm Quyền Đặc Biệt (SPECIALPERM) — Đơn Vị Tham Gia Quy Trình, Nhóm Không Cấp VPP, Vị Trí Tham
//      Gia Quy Trình (builder tự dựng, có ghép phòng ban lẫn không ghép) — xác nhận đúng hàm đọc lại
//      (getWorkflowParticipatingDepts()/isUserVppExcluded()/wfPositionPairPickerItems()) phản ánh đúng.
//   E) Cross-cutting: sửa tài khoản "admin" KHÔNG còn khoá nhầm 2 sub-tab GROUPS/SPECIALPERM (bug đã sửa
//      khi dời ra khỏi #permFieldsContainer); tìm kiếm cây phân quyền KHÔNG khớp nội dung đã dời đi;
//      không có lỗi JS/console.error nào phát sinh trong TOÀN BỘ bài test.
const path = require('path');
const http = require('http');
const fs = require('fs');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.png': 'image/png', '.svg': 'image/svg+xml'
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

// Gõ tìm + bấm chọn 1 gợi ý trong 1 ô renderMultiSelectDropdown() (data-op="gmsAdd") HOẶC
// renderPeopleMultiSelect() (data-op="pmsAdd") — cùng khuôn [data-pms-search]/[data-pms-dropdown], chỉ
// khác tên op — mirror thao tác tay thật, không gọi thẳng hàm JS nội bộ.
async function multiSelectPick(page, containerId, query, expectedLabelSubstring) {
  const input = page.locator(`#${containerId} input[data-pms-search]`);
  await input.click();
  await input.fill(query);
  await page.waitForTimeout(80);
  const option = page.locator(`#${containerId} [data-op="gmsAdd"], #${containerId} [data-op="pmsAdd"]`).filter({ hasText: expectedLabelSubstring }).first();
  await option.click();
  await page.waitForTimeout(50);
}

async function main() {
  const PORT = 9300 + Math.floor(Math.random() * 400);
  const server = await startStaticServer(PORT);
  const { chromium } = require('/opt/node22/lib/node_modules/playwright');
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', headless: true });
  const page = require('./testHarness').withAutoPane(await browser.newPage());

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err && err.message || err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (/Failed to load resource/i.test(text)) return;
      pageErrors.push('console.error: ' + text);
    }
  });
  page.on('dialog', (d) => d.accept('__DIALOG_DEFAULT__').catch(() => {}));

  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });

  // ---- Seed 1 admin đầy đủ quyền + dữ liệu nghiệp vụ tối thiểu cho cả 4 sub-tab ----
  const setup = await page.evaluate(() => {
    window.alert = () => {};
    window.confirm = () => true;
    const realFetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      if (typeof url === 'string' && !url.startsWith('/api/')) return realFetch(url, opts);
      const method = ((opts && opts.method) || 'GET').toUpperCase();
      if (method === 'GET') return { ok: true, status: 200, json: async () => ([]), blob: async () => new Blob([]) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    Object.assign(DB, {
      depts: ['Phòng CNTT', 'Phòng Kế Toán'],
      jobTitles: ['Nhân viên', 'Trưởng Phòng'],
      storeJobTitles: [{ label: 'Giám Đốc Siêu Thị' }],
      stores: ['Siêu Thị Quận 1', 'Siêu Thị Quận 2'],
      workflows: [
        { id: 'WF_1STEP', name: 'Quy trình 1 bước', steps: [{ order: 1, name: 'Phê duyệt 1' }] },
        { id: 'WF_2STEP', name: 'Quy trình 2 bước', steps: [{ order: 1, name: 'Phê duyệt 1' }, { order: 2, name: 'Phê duyệt 2' }] }
      ],
      deptWorkflows: {}, // DOC module — target cho test Áp Dụng Nhanh (chưa cấu hình gì)
      // LT10M gắn WF_2STEP (không phải WF_1STEP) để có đủ 2 bước khớp đúng 2 dòng cấu hình MIXED test A2/A3.
      // approvers Bước 1 = ['tp.cntt'] (DỮ LIỆU CŨ, từ TRƯỚC đợt "Dọn UI chết") để test A7 xác nhận
      // saveItPriceTierWorkflowConfig() GIỮ NGUYÊN giá trị này khi lưu lại mẫu quy trình (không bị xoá
      // thành {} chỉ vì picker không còn render trong DOM).
      operationOrderStoreTierWorkflows: { LT10M: { workflowId: 'WF_2STEP', approvers: { 1: ['tp.cntt'] } } },
      operationOrderHOTierWorkflows: {},
      operationOrderStoreMixedApprovalRules: [],
      submissionApprovalGroups: [], submissionApprovalLevels: [],
      contractApprovalGroups: [], contractApprovalLevels: [],
      workflowParticipatingDepts: [], workflowParticipatingDeptGroups: [], vppExcludedJobTitles: [], workflowParticipatingPositions: [],
      quickApplyConfigs: [],
      deptAbbrs: {}, docCatAbbrs: {}, itPriceApprovals: [], itSupportTickets: [], itPriceMasterLists: [],
      itPriceDeptWorkflows: {}, itPriceTierWorkflows: {}, itServiceRenewals: [],
      users: [], permGroups: [], _versions: {}
    });

    const adminUser = {
      id: 1, username: 'admin', name: 'Quản Trị Viên Test', dept: 'Phòng CNTT', jobTitle: 'Nhân viên',
      email: 'admin@test.local', phone: '0900000000', perms: { admin: true }, groupIds: [], permOverrides: null, active: true
    };
    const approverUser = {
      id: 2, username: 'tp.cntt', name: 'Trưởng Phòng CNTT', dept: 'Phòng CNTT', jobTitle: 'Trưởng Phòng',
      email: 'tp@test.local', phone: '0900000001', perms: { canBeApprover: true }, groupIds: [], permOverrides: null, active: true
    };
    const storeGdUser = {
      id: 3, username: 'gd.st1', name: 'Giám Đốc Siêu Thị Quận 1', dept: 'Siêu Thị Quận 1', jobTitle: 'Giám Đốc Siêu Thị',
      email: 'gdst1@test.local', phone: '0900000002', perms: { canBeApprover: true }, groupIds: [], permOverrides: null, active: true
    };
    DB.users.push(adminUser, approverUser, storeGdUser);
    finishLogin(adminUser);
    // LỖI THẬT CỦA BÀI TEST này đã bắt được (11/2026, điều tra theo yêu cầu người dùng "xử lỗi áp dụng
    // nhanh"): finishLogin() tự khởi động startApprovalPolling() (setInterval thật mỗi 3s, xem
    // APPROVAL_POLL_INTERVAL_MS/runApprovalPollTick() ở core.js). window.fetch mock của CHÍNH bài test
    // này (ngay trên) trả `[]` (MẢNG rỗng) cho MỌI GET /api/* — đủ cho các lượt đọc 1-lần của từng
    // module, nhưng nếu nhịp poll đó rơi vào GIỮA lúc bài test đang chạy (file test đã dài ra nhiều qua
    // các đợt bổ sung A-D, tổng thời gian thật thường vượt quá 3 giây), poll gọi initDatabase() ->
    // GET /api/data -> mock trả `[]` -> initDatabase() gán `DB[key] = data[key] || []` cho MỌI key, mà
    // `data` là MẢNG nên `data[key]` luôn undefined -> TOÀN BỘ DB.* (depts/workflows/deptWorkflows/
    // users/quickApplyConfigs/...) bị XOÁ VỀ RỖNG ngay giữa bài test, không báo lỗi gì — đúng nguyên nhân
    // gây crash KHÔNG ỔN ĐỊNH đã quan sát được ở các bước B5b/B6 (TypeError đọc `.approvers` của
    // DB.deptWorkflows['Phòng CNTT'] khi nó đã biến thành mảng rỗng, hoặc TimeoutError vì #qaTplSelect
    // mất hết option do DB.workflows cũng bị xoá) — KHÔNG phải lỗi ở code sản phẩm (editQuickApplyConfig()/
    // applyQuickApplyConfig() ở module-workflow.js đều đúng), chỉ là bài test thiếu cô lập nhịp poll nền
    // không liên quan tới phạm vi đang test. Tắt hẳn nhịp poll này ngay sau khi đăng nhập test — bài test
    // không kiểm tra Approval Hub/badge số đếm nên không mất coverage gì, chỉ loại bỏ đúng nguồn gây race
    // không mong muốn.
    if (typeof stopApprovalPolling === 'function') stopApprovalPolling();
    return {
      loginOk: document.getElementById('loginSection').classList.contains('hidden'),
      headerShown: !document.getElementById('userHeader').classList.contains('hidden')
    };
  });
  record('setup: finishLogin(admin) + seed DB.* không lỗi', setup.loginOk && setup.headerShown, JSON.stringify(setup));

  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map((k) => loadModuleGroup(k))));
  await page.evaluate(() => Promise.all(Object.keys(typeof TAB_SECTION_FRAGMENT !== 'undefined' ? TAB_SECTION_FRAGMENT : {}).map(k => loadTabSectionHtml(k))));

  await page.evaluate(async () => { await switchTab('system'); setSystemSubTab('ADVWORKFLOW'); });
  await page.waitForSelector('#advWorkflowSection', { state: 'visible' });

  // =====================================================================================
  // A) 🏬 Quy Trình Đặt Hàng Siêu Thị (MIXED)
  // =====================================================================================
  await page.click('#btnAdvWorkflowSubMixed');
  await page.waitForSelector('#mixedApprovalSection', { state: 'visible' });
  await page.waitForTimeout(50);

  // A1: bảng rỗng ban đầu
  const emptyRowText = await page.locator('#mixedApprovalTableBody').innerText();
  record('A1. MIXED: bảng trống hiện đúng thông báo "Chưa có dòng cấu hình nào"', /Chưa có dòng cấu hình/.test(emptyRowText), emptyRowText);

  // A2: thêm dòng Bước 1, chức danh "Giám Đốc Siêu Thị — Siêu Thị" (danh mục storeJobTitles), KHÔNG chọn
  // siêu thị (mặc định) — đúng kịch bản thật "GD siêu thị mặc định tự khớp theo ĐÚNG siêu thị của người
  // giữ chức danh đó" (khác hẳn PERSON+ngoại lệ ở A3, xem chú thích Huong-dan-nghiep-vu.md mục Đơn Hàng).
  await page.selectOption('#maNewStep', '1');
  await page.fill('#maNewJobTitleInput', 'Giám Đốc Siêu Thị — Siêu Thị');
  await page.click('button[data-op="addMixedApprovalRule"]');
  await page.waitForTimeout(80);
  let rulesAfterA2 = await page.evaluate(() => DB.operationOrderStoreMixedApprovalRules);
  record('A2. MIXED: thêm dòng Bước 1 chức danh "Giám Đốc Siêu Thị" (danh mục Siêu Thị) qua UI -> DB có đúng 1 dòng',
    rulesAfterA2.length === 1 && rulesAfterA2[0].step === 1 && rulesAfterA2[0].mode === 'JOBTITLE' && rulesAfterA2[0].jobTitle === 'Giám Đốc Siêu Thị',
    JSON.stringify(rulesAfterA2));
  const rowsAfterA2 = await page.locator('#mixedApprovalTableBody tr').count();
  record('A2b. MIXED: bảng hiện đúng 1 dòng vừa thêm', rowsAfterA2 === 1, `rows=${rowsAfterA2}`);

  // A3: thêm dòng Bước 2, người cụ thể "tp.cntt", ngoại lệ đúng "Siêu Thị Quận 1"
  await page.selectOption('#maNewStep', '2');
  await page.selectOption('#maNewMode', 'PERSON');
  await page.waitForTimeout(30);
  await page.fill('#maNewPersonInput', 'Trưởng Phòng CNTT (tp.cntt) - Phòng CNTT');
  await multiSelectPick(page, 'maNewStoresPicker', 'Siêu Thị Quận 1', 'Siêu Thị Quận 1');
  await page.click('button[data-op="addMixedApprovalRule"]');
  await page.waitForTimeout(80);
  const rulesAfterA3 = await page.evaluate(() => DB.operationOrderStoreMixedApprovalRules);
  const rowA3 = rulesAfterA3.find(r => r.step === 2);
  record('A3. MIXED: thêm dòng Bước 2 NGƯỜI CỤ THỂ + siêu thị ngoại lệ qua UI -> DB đúng',
    !!rowA3 && rowA3.mode === 'PERSON' && rowA3.username === 'tp.cntt' && Array.isArray(rowA3.stores) && rowA3.stores.includes('Siêu Thị Quận 1'),
    JSON.stringify(rowA3));

  // A4: business logic THẬT (client mirror) — computeOperationOrderStoreMixedApproversClient() (core.js)
  // phải trả đúng người cho từng Bước/Siêu Thị dựa trên 2 dòng vừa thêm qua UI ở trên — đây CHÍNH LÀ hàm
  // dùng để hiển thị/preview approver thật ở màn tạo/duyệt đơn, không phải hàm test tự viết riêng.
  // Tham số thứ 3 "LT10M" (10/2026, đợt thêm "Mức" cho Đặt Hàng Siêu Thị — xem module-workflow.js
  // addMixedApprovalRule()): mọi dòng MỚI thêm qua UI nay LUÔN được gán đúng Mức đang xem ở dropdown
  // "Đang xem Mức" (mặc định mức đầu tiên "LT10M" khi chưa đổi, đúng như A2/A3 ở trên) — khác hẳn
  // dòng cấu hình CŨ trước khi có tính năng này (wildcard, không tier). Gọi hàm mà KHÔNG truyền tier sẽ
  // không khớp được dòng cụ thể-mức vừa thêm (tier undefined !== 'LT10M'), nên test phải truyền đúng mức.
  const resolveCheck = await page.evaluate(() => {
    if (typeof computeOperationOrderStoreMixedApproversClient !== 'function') return { hasResolver: false };
    const q1 = computeOperationOrderStoreMixedApproversClient('Siêu Thị Quận 1', [1, 2], 'LT10M');
    const q2 = computeOperationOrderStoreMixedApproversClient('Siêu Thị Quận 2', [1, 2], 'LT10M');
    return { hasResolver: true, q1, q2 };
  });
  if (resolveCheck.hasResolver) {
    record('A4a. MIXED business logic: Bước 1 (chức danh "Giám Đốc Siêu Thị", mặc định) CHỈ khớp "gd.st1" ở ĐÚNG Siêu Thị Quận 1 (nơi gd.st1 thuộc về), KHÔNG khớp ở Quận 2',
      resolveCheck.q1[1].includes('gd.st1') && !resolveCheck.q2[1].includes('gd.st1'), JSON.stringify(resolveCheck));
    record('A4b. MIXED business logic: Bước 2 (người cụ thể, ngoại lệ ĐÚNG Siêu Thị Quận 1) khớp "tp.cntt" ở Quận 1',
      resolveCheck.q1[2].includes('tp.cntt'), JSON.stringify(resolveCheck.q1));
    record('A4c. MIXED business logic: Bước 2 KHÔNG khớp ai ở Siêu Thị Quận 2 (ngoại lệ chỉ áp dụng đúng Siêu Thị Quận 1)',
      !resolveCheck.q2[2].includes('tp.cntt'), JSON.stringify(resolveCheck.q2));
  } else {
    record('A4. MIXED business logic: FAIL — không tìm thấy computeOperationOrderStoreMixedApproversClient() ở core.js', false);
  }

  // A4d: chốt hạ bằng resolveOperationOrderWorkflowConfigForItemClient() (điểm CHUNG duy nhất mọi nơi
  // hiển thị/kiểm quyền 1 đơn hàng THẬT đọc qua) trên 1 đơn nháp Siêu Thị Quận 1 — phải trả approvers
  // Bước 1 chứa "tp.cntt" (khớp đúng cấu hình vừa thêm qua UI ở A2/A3, KHÔNG gọi hàm test tự viết riêng).
  const itemConfigCheck = await page.evaluate(() => {
    if (typeof resolveOperationOrderWorkflowConfigForItemClient !== 'function') return { skipped: true };
    const cfg = resolveOperationOrderWorkflowConfigForItemClient({ orderLocationType: 'STORE', dept: 'Siêu Thị Quận 1', amount: 5000000, itemsTotal: 5000000 });
    return { skipped: false, workflowId: cfg && cfg.workflowId, approversStep1: cfg && cfg.approvers && cfg.approvers[1], approversStep2: cfg && cfg.approvers && cfg.approvers[2] };
  });
  if (!itemConfigCheck.skipped) {
    record('A4d. MIXED end-to-end: resolveOperationOrderWorkflowConfigForItemClient() (điểm tra approver DUY NHẤT cho 1 đơn thật) trả đúng "gd.st1" Bước 1 + "tp.cntt" Bước 2 cho đơn Siêu Thị Quận 1',
      Array.isArray(itemConfigCheck.approversStep1) && itemConfigCheck.approversStep1.includes('gd.st1')
        && Array.isArray(itemConfigCheck.approversStep2) && itemConfigCheck.approversStep2.includes('tp.cntt'),
      JSON.stringify(itemConfigCheck));
  } else {
    record('A4d. MIXED end-to-end: FAIL — không tìm thấy resolveOperationOrderWorkflowConfigForItemClient() ở core.js', false);
  }

  // A5: xoá dòng Bước 1
  await page.evaluate(() => { window.confirm = () => true; });
  const deleteBtnStep1 = page.locator('#mixedApprovalTableBody tr', { hasText: 'Bước 1' }).locator('button[data-op="deleteMixedApprovalRule"]');
  await deleteBtnStep1.click();
  await page.waitForTimeout(80);
  const rulesAfterA5 = await page.evaluate(() => DB.operationOrderStoreMixedApprovalRules);
  record('A5. MIXED: xoá dòng Bước 1 qua UI -> DB chỉ còn 1 dòng (Bước 2)',
    rulesAfterA5.length === 1 && rulesAfterA5[0].step === 2, JSON.stringify(rulesAfterA5));

  // A6: banner cảnh báo "người duyệt KHÔNG còn tác dụng ở đây, cấu hình ở sub-tab..." (renderItPriceTierWorkflowTab(),
  // module-itsupport-tier.js — dùng CHUNG cho mọi module pureTier, kể cả OPERATION_ORDER_STORE, hiển thị
  // ở màn "🔄 Quy Trình & Phê Duyệt" khi chọn đúng module "Vận Hành - Đặt Hàng Tại Siêu Thị") phải dùng
  // ĐÚNG tên mới "🏬 Quy Trình Đặt Hàng Siêu Thị", không còn sót tên cũ "Quy Trình Hỗn Hợp".
  // Đợt "Dọn UI chết" (10/2026, người dùng hỏi lại + xác nhận "ẩn hẳn"): picker người duyệt/"Theo vị trí"
  // ở các thẻ bên dưới KHÔNG còn render nữa (không chỉ cảnh báo), nên banner đổi từ "...KHÔNG còn tác
  // dụng" (coi như vẫn còn hiện UI chết) sang "Màn này chỉ còn dùng để..." — kiểm đúng cụm mới.
  await page.evaluate(async () => { await switchTab('system'); setSystemSubTab('WORKFLOW'); switchWfModule('OPERATION_ORDER_STORE'); });
  await page.waitForTimeout(80);
  const bannerCheck = await page.evaluate(() => {
    const text = document.body.innerText;
    return {
      hasNewName: text.includes('Quy Trình Đặt Hàng Siêu Thị'),
      hasOldName: text.includes('Quy Trình Hỗn Hợp'),
      hasNoEffectNote: text.includes('Màn này chỉ còn dùng để'),
      pickerHidden: !document.querySelector('[id^="wfTierApproverPicker_"]')
    };
  });
  record('A6. Banner cảnh báo ở "🔄 Quy Trình & Phê Duyệt" (module Đặt Hàng Tại Siêu Thị) dùng ĐÚNG tên mới, picker người duyệt chết ĐÃ ẨN HẲN',
    bannerCheck.hasNewName && bannerCheck.hasNoEffectNote && !bannerCheck.hasOldName && bannerCheck.pickerHidden, JSON.stringify(bannerCheck));

  // A7: bấm "Lưu Cấu Hình [≤ 10 triệu]" (CHỈ còn chọn mẫu quy trình tác dụng thật) ngay trên màn đang
  // hiện UI đã ẩn picker ở A6 — xác nhận collectItPriceTierWorkflowConfig() GIỮ NGUYÊN approvers CŨ
  // ({1:['tp.cntt']}, seed ở trên) trong DB, KHÔNG xoá thành {} dù DOM không còn checkbox nào để đọc.
  await page.click('button[data-op="saveItPriceTierWorkflowConfig"][data-arg0="LT10M"]');
  await page.waitForTimeout(80);
  const tierCfgAfterSave = await page.evaluate(() => DB.operationOrderStoreTierWorkflows.LT10M);
  record('A7. Lưu Cấu Hình [≤ 10 triệu] khi picker đã ẩn -> approvers CŨ ({1:["tp.cntt"]}) được GIỮ NGUYÊN trong DB (không bị xoá thành rỗng)',
    !!tierCfgAfterSave && JSON.stringify(tierCfgAfterSave.approvers) === JSON.stringify({ 1: ['tp.cntt'] }) && tierCfgAfterSave.workflowId === 'WF_2STEP',
    JSON.stringify(tierCfgAfterSave));

  await page.evaluate(async () => { await switchTab('system'); setSystemSubTab('ADVWORKFLOW'); setAdvWorkflowSubTab('MIXED'); });
  await page.waitForTimeout(50);

  // =====================================================================================
  // B) ⚡ Áp Dụng Nhanh (QUICKAPPLY)
  // =====================================================================================
  await page.click('#btnAdvWorkflowSubQuickApply');
  await page.waitForSelector('#quickApplySection', { state: 'visible' });
  await page.waitForTimeout(50);

  const emptyQaList = await page.locator('#quickApplyConfigList').innerText();
  record('B1. QUICKAPPLY: danh sách cấu hình trống ban đầu hiện đúng thông báo', /Chưa có cấu hình/.test(emptyQaList), emptyQaList);

  // B2: tạo cấu hình mới — mẫu WF_1STEP, module DOC
  // Pattern "thu gọn form nhập" (10/2026): #quickApplyAddForm giờ mặc định ẨN, phải bấm "+ Thêm Cấu
  // Hình Áp Dụng Nhanh" (openQuickApplyConfigForm()) để mở ra trước khi tương tác thật qua UI.
  await page.click('#btnQuickApplyConfigNew');
  await page.waitForSelector('#quickApplyAddForm', { state: 'visible' });
  await page.selectOption('#qaTplSelect', 'WF_1STEP');
  await page.locator('#qaModuleGrid .qaModuleCheck[value="DOC"]').check();
  await page.click('#btnSaveQaConfig');
  await page.waitForTimeout(80);
  const configsAfterB2 = await page.evaluate(() => DB.quickApplyConfigs);
  record('B2. QUICKAPPLY: tạo cấu hình (mẫu WF_1STEP, module DOC) qua UI -> DB có đúng 1 cấu hình',
    configsAfterB2.length === 1 && configsAfterB2[0].workflowId === 'WF_1STEP' && configsAfterB2[0].modules.includes('DOC'),
    JSON.stringify(configsAfterB2));

  // B3: xem trước tác động — phải liệt kê đúng 2 phòng ban (DOC chưa cấu hình cho cả 2)
  const cfgId = configsAfterB2[0].id;
  await page.click(`button[data-op="showQuickApplyConfigImpact"][data-arg0="${cfgId}"]`);
  await page.waitForTimeout(60);
  const impactText = await page.locator(`#qaImpact_${cfgId}`).innerText();
  record('B3. QUICKAPPLY: "🔍 Xem Trước" liệt kê đúng 2 phòng ban đang thiếu cấu hình Tài liệu',
    /Phòng CNTT/.test(impactText) && /Phòng Kế Toán/.test(impactText) && /2 mục/.test(impactText),
    impactText);

  // B4: áp dụng thật — DB.deptWorkflows phải được điền cho cả 2 phòng ban
  await page.click(`button[data-op="applyQuickApplyConfig"][data-arg0="${cfgId}"]`);
  await page.waitForTimeout(80);
  const deptWfAfterB4 = await page.evaluate(() => DB.deptWorkflows);
  record('B4. QUICKAPPLY: bấm "⚡ Áp Dụng" -> DB.deptWorkflows điền ĐÚNG cả 2 phòng ban với workflowId WF_1STEP',
    deptWfAfterB4['Phòng CNTT']?.workflowId === 'WF_1STEP' && deptWfAfterB4['Phòng Kế Toán']?.workflowId === 'WF_1STEP',
    JSON.stringify(deptWfAfterB4));

  // B5: áp dụng lại lần 2 -> KHÔNG được ghi đè (đã có cấu hình từ B4)
  const deptWfSnapshotB4 = JSON.parse(JSON.stringify(deptWfAfterB4));
  await page.evaluate(() => { window.deptWorkflows_ptCntt_manual_marker = (DB.deptWorkflows['Phòng CNTT'].approvers = { 1: ['tp.cntt'] }); });
  await page.click(`button[data-op="showQuickApplyConfigImpact"][data-arg0="${cfgId}"]`);
  await page.waitForTimeout(60);
  const impactAfterB5 = await page.locator(`#qaImpact_${cfgId}`).innerText();
  record('B5. QUICKAPPLY: sau khi đã áp dụng, "Xem Trước" báo KHÔNG còn mục nào thiếu (không tự ghi đè cấu hình đã có)',
    /Không còn mục nào thiếu/.test(impactAfterB5), impactAfterB5);
  const deptWfAfterB5Check = await page.evaluate(() => DB.deptWorkflows['Phòng CNTT'].approvers);
  record('B5b. QUICKAPPLY: approvers đã gán tay ở "Phòng CNTT" (bước 1 = tp.cntt) KHÔNG bị Áp Dụng Nhanh đụng tới',
    JSON.stringify(deptWfAfterB5Check) === JSON.stringify({ 1: ['tp.cntt'] }), JSON.stringify(deptWfAfterB5Check));

  // B6: sửa cấu hình — đổi mẫu sang WF_2STEP
  await page.click(`button[data-op="editQuickApplyConfig"][data-arg0="${cfgId}"]`);
  await page.waitForTimeout(50);
  await page.selectOption('#qaTplSelect', 'WF_2STEP');
  await page.click('#btnSaveQaConfig');
  await page.waitForTimeout(80);
  const configsAfterB6 = await page.evaluate(() => DB.quickApplyConfigs);
  record('B6. QUICKAPPLY: sửa cấu hình đổi mẫu sang WF_2STEP qua UI -> DB cập nhật đúng (vẫn 1 cấu hình, không tạo trùng)',
    configsAfterB6.length === 1 && configsAfterB6[0].workflowId === 'WF_2STEP', JSON.stringify(configsAfterB6));

  // B7: xoá cấu hình
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click(`button[data-op="deleteQuickApplyConfig"][data-arg0="${cfgId}"]`);
  await page.waitForTimeout(80);
  const configsAfterB7 = await page.evaluate(() => DB.quickApplyConfigs);
  record('B7. QUICKAPPLY: xoá cấu hình qua UI -> DB rỗng lại', configsAfterB7.length === 0, JSON.stringify(configsAfterB7));

  // =====================================================================================
  // C) 🖋️ Nhóm Phê Duyệt Trình/HĐ (GROUPS)
  // =====================================================================================
  await page.click('#btnAdvWorkflowSubGroups');
  await page.waitForSelector('#advWorkflowSubGroups', { state: 'visible' });
  await page.waitForTimeout(50);

  // C1: thêm nhóm phê duyệt Văn Bản Trình (prompt() trả về tên nhóm)
  await page.evaluate(() => { window.prompt = () => 'Xin Ý Kiến Ban GĐ'; });
  await page.click('button[data-op="addApprovalGroup"][data-arg0="submission"]');
  await page.waitForTimeout(80);
  const subGroupsAfterC1 = await page.evaluate(() => DB.submissionApprovalGroups);
  record('C1. GROUPS (Văn Bản Trình): thêm nhóm mới qua UI -> DB có đúng 1 nhóm "Xin Ý Kiến Ban GĐ"',
    subGroupsAfterC1.length === 1 && subGroupsAfterC1[0].label === 'Xin Ý Kiến Ban GĐ' && subGroupsAfterC1[0].blocking === true,
    JSON.stringify(subGroupsAfterC1));

  // C2: đổi tên nhóm qua input trực tiếp trên bảng
  const subGroupId = subGroupsAfterC1[0].id;
  const renameInput = page.locator(`input[data-op-change="renameApprovalGroup"][data-arg1="${subGroupId}"]`);
  await renameInput.fill('Xin Ý Kiến Ban Giám Đốc');
  await renameInput.dispatchEvent('change');
  await page.waitForTimeout(60);
  const subGroupsAfterC2 = await page.evaluate(() => DB.submissionApprovalGroups);
  record('C2. GROUPS: đổi tên nhóm qua ô input trực tiếp -> DB cập nhật đúng tên mới',
    subGroupsAfterC2[0].label === 'Xin Ý Kiến Ban Giám Đốc', JSON.stringify(subGroupsAfterC2));

  // C3: gán thành viên cho nhóm (chọn "tp.cntt") rồi bấm Lưu Thành Viên
  const pickerId = `apgMemberPicker_submission_${subGroupId}`;
  await multiSelectPick(page, pickerId, 'Trưởng Phòng CNTT', 'Trưởng Phòng CNTT');
  await page.click(`button[data-op="saveApprovalGroupMembers"][data-arg0="submission"][data-arg1="${subGroupId}"]`);
  await page.waitForTimeout(80);
  const subGroupsAfterC3 = await page.evaluate(() => DB.submissionApprovalGroups);
  record('C3. GROUPS: gán thành viên "tp.cntt" cho nhóm qua UI + bấm Lưu -> DB.members đúng',
    JSON.stringify(subGroupsAfterC3[0].members) === JSON.stringify(['tp.cntt']), JSON.stringify(subGroupsAfterC3));

  // C3.5: gán "Nhãn Phê Duyệt" riêng cho nhóm qua ô input mới thêm trên bảng — lan toả tới nút bấm
  // Duyệt/chân ký in của tờ trình MỚI tick nhóm này (task #47 mở rộng sang Nhóm Phê Duyệt Trình/HĐ,
  // trước đây chỉ có ở "🛠️ Định Nghĩa Các Mẫu Bước Phê Duyệt").
  const actionLabelInput = page.locator(`input[data-op-change="updateApprovalGroupActionLabel"][data-arg1="${subGroupId}"]`);
  await actionLabelInput.fill('Xác Nhận');
  await actionLabelInput.dispatchEvent('change');
  await page.waitForTimeout(60);
  const subGroupsAfterC3_5 = await page.evaluate(() => DB.submissionApprovalGroups);
  record('C3.5. GROUPS: gán "Nhãn Phê Duyệt" = "Xác Nhận" qua ô input mới -> DB.actionLabel cập nhật đúng',
    subGroupsAfterC3_5[0].actionLabel === 'Xác Nhận', JSON.stringify(subGroupsAfterC3_5));

  const layerActionLabelCheck = await page.evaluate(() => {
    const layers = getSubmissionApprovalLayers();
    const layer = layers.find(l => l.key === DB.submissionApprovalGroups[0].id);
    return layer && layer.actionLabel;
  });
  record('C3.5b. GROUPS business logic: getSubmissionApprovalLayers() phản ánh ĐÚNG actionLabel vừa gán',
    layerActionLabelCheck === 'Xác Nhận', String(layerActionLabelCheck));

  // Xác nhận end-to-end: buildEffectiveSubmissionWorkflow() (dựng quy trình hiệu lực lúc TẠO tờ trình
  // mới) phải gắn ĐÚNG actionLabel này vào bước do nhóm sinh ra — đây chính là dữ liệu resolveStepActionLabel()
  // đọc để quyết định nhãn nút bấm/chân ký in.
  const effectiveWfCheck = await page.evaluate((groupId) => {
    const wf = buildEffectiveSubmissionWorkflow('Đề Xuất Mua Sắm', 'Phòng CNTT', [groupId], {}, null);
    const step = wf.steps.find(s => s.layerKey === groupId);
    return step && step.actionLabel;
  }, subGroupId);
  record('C3.5c. GROUPS business logic: buildEffectiveSubmissionWorkflow() gắn actionLabel vào ĐÚNG bước sinh ra từ nhóm',
    effectiveWfCheck === 'Xác Nhận', String(effectiveWfCheck));

  // C4: business logic THẬT — getSubmissionApprovalLayers() (core.js, nguồn trực tiếp cho ô "Phê duyệt"
  // ở form tạo Văn Bản Trình — trả shape {key,label,blocking,...}, key = alias của id) phải phản ánh ĐÚNG
  // tên nhóm vừa đổi qua UI; members KHÔNG nằm trong shape này (chỉ dùng nội bộ form admin) nên xác nhận
  // riêng thẳng từ DB (đã gán qua C3, cùng nguồn UI vừa thao tác).
  const layersCheck = await page.evaluate(() => {
    if (typeof getSubmissionApprovalLayers !== 'function') return { skipped: true };
    const layers = getSubmissionApprovalLayers();
    const layer = layers.find(l => l.key === DB.submissionApprovalGroups[0].id);
    return { skipped: false, found: !!layer, label: layer && layer.label, blocking: layer && layer.blocking };
  });
  if (!layersCheck.skipped) {
    record('C4. GROUPS business logic: getSubmissionApprovalLayers() (nguồn ô "Phê duyệt" form tạo Văn Bản Trình) phản ánh ĐÚNG tên nhóm vừa đổi qua UI',
      layersCheck.found && layersCheck.label === 'Xin Ý Kiến Ban Giám Đốc' && layersCheck.blocking === true,
      JSON.stringify(layersCheck));
  } else {
    record('C4. GROUPS business logic: FAIL — không tìm thấy getSubmissionApprovalLayers() ở core.js', false);
  }

  // C5: thêm Cấp Phê Duyệt Cuối Cùng mới (Văn Bản Trình)
  await page.evaluate(() => { window.prompt = () => 'Cấp Thử Nghiệm'; });
  await page.click('button[data-op="addApprovalLevel"][data-arg0="submission"]');
  await page.waitForTimeout(80);
  const subLevelsAfterC5 = await page.evaluate(() => DB.submissionApprovalLevels);
  record('C5. GROUPS: thêm Cấp Phê Duyệt Cuối Cùng mới (Văn Bản Trình) qua UI -> DB có đúng 1 cấp',
    subLevelsAfterC5.length === 1 && subLevelsAfterC5[0].label === 'Cấp Thử Nghiệm', JSON.stringify(subLevelsAfterC5));

  // C6: xoá nhóm phê duyệt vừa tạo
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click(`button[data-op="deleteApprovalGroup"][data-arg0="submission"][data-arg1="${subGroupId}"]`);
  await page.waitForTimeout(80);
  const subGroupsAfterC6 = await page.evaluate(() => DB.submissionApprovalGroups);
  record('C6. GROUPS: xoá nhóm phê duyệt qua UI -> DB rỗng lại', subGroupsAfterC6.length === 0, JSON.stringify(subGroupsAfterC6));

  // C7: LẶP LẠI cho Hợp Đồng (contract) — engine dùng chung, xác nhận 2 module KHÔNG lẫn dữ liệu của nhau
  await page.evaluate(() => { window.prompt = () => 'Nhóm HĐ Thử Nghiệm'; });
  await page.click('button[data-op="addApprovalGroup"][data-arg0="contract"]');
  await page.waitForTimeout(80);
  const contractGroupsAfterC7 = await page.evaluate(() => DB.contractApprovalGroups);
  const subGroupsStillEmpty = await page.evaluate(() => DB.submissionApprovalGroups);
  record('C7. GROUPS (Hợp Đồng): thêm nhóm mới KHÔNG lẫn/ảnh hưởng dữ liệu nhóm Văn Bản Trình (đã xoá ở C6)',
    contractGroupsAfterC7.length === 1 && contractGroupsAfterC7[0].label === 'Nhóm HĐ Thử Nghiệm' && subGroupsStillEmpty.length === 0,
    JSON.stringify({ contractGroupsAfterC7, subGroupsStillEmpty }));
  // Hợp đồng KHÔNG có cột "Chặn Quy Trình?" (hasBlocking:false) — xác nhận field đó không được gán.
  record('C7b. GROUPS (Hợp Đồng): nhóm mới KHÔNG có field "blocking" (đúng cấu hình hasBlocking:false của Hợp Đồng)',
    contractGroupsAfterC7[0].blocking === undefined, JSON.stringify(contractGroupsAfterC7[0]));

  const contractGroupId = contractGroupsAfterC7[0].id;
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click(`button[data-op="deleteApprovalGroup"][data-arg0="contract"][data-arg1="${contractGroupId}"]`);
  await page.waitForTimeout(80);

  // =====================================================================================
  // C8) 🖊️ Nhóm Phê Duyệt Cuối (EXTRAAPPROVAL) — sub-tab thứ 5 (10/2026), dùng chung ĐÚNG engine
  // renderApprovalGroupsTable()/renderApprovalLevelsTable() vừa xác nhận ở C1-C7 (Văn Bản Trình/Hợp
  // Đồng), nay áp cho 10 moduleKey khác (DOC/CAR/OFFICE_BUY/OFFICE_FIX/VPP/PAYMENT/ITPRICE_RETAIL/
  // ITPRICE_WHOLESALE/OPERATION_ORDER_STORE/OPERATION_ORDER_HO). Xác nhận đúng yêu cầu người dùng:
  // (1) cột "Nhãn Phê Duyệt" có mặt, (2) cờ "Chỉ 1 Người?" khoá cứng 1 người/cho chọn nhiều người
  // GIỐNG HỆT Hợp Đồng, (3) mỗi quy trình (moduleKey) có bộ dữ liệu ĐỘC LẬP hoàn toàn.
  // =====================================================================================
  await page.click('#btnAdvWorkflowSubExtraApproval');
  await page.waitForSelector('#advWorkflowSubExtraApproval', { state: 'visible' });
  await page.waitForTimeout(50);

  const exDefaultModuleKey = await page.locator('#extraApprovalModuleKeySelect').inputValue();
  record('C8.0. EXTRAAPPROVAL: dropdown mặc định chọn "DOC" (Tài Liệu)', exDefaultModuleKey === 'DOC', exDefaultModuleKey);

  // C8.1: thêm nhóm phê duyệt cho DOC
  await page.evaluate(() => { window.prompt = () => 'Nhóm Thẩm Định Tài Liệu'; });
  await page.click('button[data-op="addApprovalGroup"][data-arg0="DOC"]');
  await page.waitForTimeout(80);
  const docGroupsAfterC8_1 = await page.evaluate(() => DB.extraApprovalGroups_DOC);
  record('C8.1. EXTRAAPPROVAL (DOC): thêm nhóm mới qua UI -> DB.extraApprovalGroups_DOC có đúng 1 nhóm',
    docGroupsAfterC8_1.length === 1 && docGroupsAfterC8_1[0].label === 'Nhóm Thẩm Định Tài Liệu', JSON.stringify(docGroupsAfterC8_1));
  record('C8.1b. EXTRAAPPROVAL (DOC): nhóm mới KHÔNG có field "blocking" (hasBlocking:false, giống cấu hình Hợp Đồng)',
    docGroupsAfterC8_1[0].blocking === undefined, JSON.stringify(docGroupsAfterC8_1[0]));
  const docGroupId = docGroupsAfterC8_1[0].id;

  // C8.2: cột "Nhãn Phê Duyệt" — có mặt trên bảng + gán được, giống Hợp Đồng/Văn Bản Trình
  const exHeaderText = await page.locator('#extraApprovalGroupsAdminWrap thead').innerText();
  record('C8.2. EXTRAAPPROVAL: bảng Nhóm có cột "Nhãn Phê Duyệt" và "Chỉ 1 Người?" (đúng yêu cầu giống Hợp Đồng)',
    exHeaderText.includes('Nhãn Phê Duyệt') && exHeaderText.includes('Chỉ 1 Người?'), exHeaderText);

  const exActionLabelInput = page.locator(`input[data-op-change="updateApprovalGroupActionLabel"][data-arg0="DOC"][data-arg1="${docGroupId}"]`);
  await exActionLabelInput.fill('Thẩm Định');
  await exActionLabelInput.dispatchEvent('change');
  await page.waitForTimeout(60);
  const docGroupsAfterC8_2 = await page.evaluate(() => DB.extraApprovalGroups_DOC);
  record('C8.2b. EXTRAAPPROVAL (DOC): gán "Nhãn Phê Duyệt" = "Thẩm Định" -> DB.actionLabel cập nhật đúng',
    docGroupsAfterC8_2[0].actionLabel === 'Thẩm Định', JSON.stringify(docGroupsAfterC8_2));

  // C8.3: gán 1 thành viên rồi bật "Chỉ 1 Người?" — khoá cứng còn đúng 1 người (giống Hợp Đồng)
  const docPickerId = `apgMemberPicker_DOC_${docGroupId}`;
  await multiSelectPick(page, docPickerId, 'Trưởng Phòng CNTT', 'Trưởng Phòng CNTT');
  await page.click(`button[data-op="saveApprovalGroupMembers"][data-arg0="DOC"][data-arg1="${docGroupId}"]`);
  await page.waitForTimeout(80);
  const docGroupsAfterC8_3 = await page.evaluate(() => DB.extraApprovalGroups_DOC);
  record('C8.3. EXTRAAPPROVAL (DOC): gán thành viên "tp.cntt" (chưa khoá "Chỉ 1 Người") -> DB.members đúng',
    JSON.stringify(docGroupsAfterC8_3[0].members) === JSON.stringify(['tp.cntt']), JSON.stringify(docGroupsAfterC8_3));

  const singleApproverCheckbox = page.locator(`input[data-op-change="toggleApprovalGroupFlag"][data-arg0="DOC"][data-arg1="${docGroupId}"][data-arg2="singleApprover"]`);
  await singleApproverCheckbox.check();
  await page.waitForTimeout(80);
  const docGroupsAfterC8_4 = await page.evaluate(() => DB.extraApprovalGroups_DOC);
  record('C8.4. EXTRAAPPROVAL (DOC): bật "Chỉ 1 Người?" -> DB.singleApprover = true (khoá cứng 1 người, giống Hợp Đồng)',
    docGroupsAfterC8_4[0].singleApprover === true, JSON.stringify(docGroupsAfterC8_4));
  const singleSelectExists = await page.locator(`#${docPickerId} select.apg-single-select`).count();
  record('C8.4b. EXTRAAPPROVAL (DOC): bật "Chỉ 1 Người?" -> ô chọn thành viên đổi sang select ĐÚNG 1 người (khác widget chọn nhiều)',
    singleSelectExists === 1, String(singleSelectExists));

  // C8.5: thêm Cấp Phê Duyệt Cuối Cùng cho DOC
  await page.evaluate(() => { window.prompt = () => 'Cấp Đặc Biệt DOC'; });
  await page.click('button[data-op="addApprovalLevel"][data-arg0="DOC"]');
  await page.waitForTimeout(80);
  const docLevelsAfterC8_5 = await page.evaluate(() => DB.extraApprovalLevels_DOC);
  record('C8.5. EXTRAAPPROVAL (DOC): thêm Cấp Phê Duyệt Cuối Cùng mới qua UI -> DB có đúng 1 cấp',
    docLevelsAfterC8_5.length === 1 && docLevelsAfterC8_5[0].label === 'Cấp Đặc Biệt DOC', JSON.stringify(docLevelsAfterC8_5));

  // C8.6: đổi dropdown sang moduleKey khác (CAR) — xác nhận dữ liệu 10 quy trình ĐỘC LẬP hoàn toàn,
  // không lẫn/ảnh hưởng lẫn nhau (đúng yêu cầu "mỗi quy trình có nhóm phê duyệt và cấp phê duyệt khác nhau").
  await page.selectOption('#extraApprovalModuleKeySelect', 'CAR');
  await page.waitForTimeout(80);
  const carGroupsBeforeAdd = await page.evaluate(() => DB.extraApprovalGroups_CAR);
  record('C8.6. EXTRAAPPROVAL: chuyển sang moduleKey "CAR" -> DB.extraApprovalGroups_CAR RỖNG (chưa cấu hình, không lẫn dữ liệu của DOC)',
    !carGroupsBeforeAdd || carGroupsBeforeAdd.length === 0, JSON.stringify(carGroupsBeforeAdd));
  const carHeaderText = await page.locator('#extraApprovalGroupsAdminWrap').innerText();
  record('C8.6b. EXTRAAPPROVAL: bảng CAR hiện trống ("Chưa có nhóm nào")',
    /Chưa có nhóm nào/.test(carHeaderText), carHeaderText);

  await page.evaluate(() => { window.prompt = () => 'Nhóm Duyệt Xe Cấp Cao'; });
  await page.click('button[data-op="addApprovalGroup"][data-arg0="CAR"]');
  await page.waitForTimeout(80);
  const carGroupsAfterAdd = await page.evaluate(() => DB.extraApprovalGroups_CAR);
  const docGroupsStillIntact = await page.evaluate(() => DB.extraApprovalGroups_DOC);
  record('C8.7. EXTRAAPPROVAL: thêm nhóm cho "CAR" KHÔNG ảnh hưởng dữ liệu "DOC" đã cấu hình ở trên (10 quy trình độc lập)',
    carGroupsAfterAdd.length === 1 && carGroupsAfterAdd[0].label === 'Nhóm Duyệt Xe Cấp Cao' &&
    docGroupsStillIntact.length === 1 && docGroupsStillIntact[0].label === 'Nhóm Thẩm Định Tài Liệu' && docGroupsStillIntact[0].singleApprover === true,
    JSON.stringify({ carGroupsAfterAdd, docGroupsStillIntact }));

  // Dọn dẹp nhóm CAR vừa tạo (không cần thiết cho phần còn lại của bài test)
  const carGroupId = carGroupsAfterAdd[0].id;
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click(`button[data-op="deleteApprovalGroup"][data-arg0="CAR"][data-arg1="${carGroupId}"]`);
  await page.waitForTimeout(80);

  // =====================================================================================
  // D) 🧩 Nhóm Quyền Đặc Biệt (SPECIALPERM)
  // =====================================================================================
  await page.click('#btnAdvWorkflowSubSpecialPerm');
  await page.waitForSelector('#advWorkflowSubSpecialPerm', { state: 'visible' });
  await page.waitForTimeout(50);

  // D1: Đơn Vị Tham Gia Quy Trình (NHIỀU NHÓM) — thêm 1 nhóm, chọn "Phòng CNTT" + "Siêu Thị Quận 1"
  // (12/2026, yêu cầu người dùng kèm ảnh chụp: "cho bộ lọc của các siêu thị vào đây để tôi add siêu thị
  // vào quy trình... có siêu thị nào muốn đưa vào quy trình xử lý cùng HO" — ô chọn giờ liệt kê CẢ
  // DB.depts lẫn DB.stores) + module "Tài liệu", bấm Lưu.
  await page.click('[data-op="addWorkflowParticipatingDeptGroup"]');
  await page.waitForTimeout(50);
  const grpId = await page.evaluate(() => _wfDeptGroupsDraft[0].id);
  await multiSelectPick(page, `wfDeptGroupDepts_${grpId}`, 'Phòng CNTT', 'Phòng CNTT');
  await multiSelectPick(page, `wfDeptGroupDepts_${grpId}`, 'Siêu Thị Quận 1', 'Siêu Thị Quận 1');
  await multiSelectPick(page, `wfDeptGroupModules_${grpId}`, 'Tài liệu', 'Tài liệu');
  await page.click('button[data-op="saveWorkflowParticipatingDeptGroups"]');
  await page.waitForTimeout(80);
  const groupsAfterD1 = await page.evaluate(() => DB.workflowParticipatingDeptGroups);
  record('D1. SPECIALPERM: thêm nhóm mới (Phòng CNTT + Siêu Thị Quận 1 + module DOC) qua UI + Lưu -> DB đúng, siêu thị chọn được CÙNG phòng ban trong 1 nhóm',
    Array.isArray(groupsAfterD1) && groupsAfterD1.length === 1 &&
    JSON.stringify(groupsAfterD1[0].depts) === JSON.stringify(['Phòng CNTT', 'Siêu Thị Quận 1']) &&
    JSON.stringify(groupsAfterD1[0].moduleKeys) === JSON.stringify(['DOC']), JSON.stringify(groupsAfterD1));
  const getDeptsCheck = await page.evaluate(() => typeof getWorkflowParticipatingDepts === 'function'
    ? { claimed: getWorkflowParticipatingDepts('DOC'), unclaimed: getWorkflowParticipatingDepts('CAR') }
    : null);
  record('D1b. SPECIALPERM business logic: getWorkflowParticipatingDepts(moduleKey) — module ĐÃ claim (DOC) trả ĐÚNG danh sách nhóm (gồm cả siêu thị), module CHƯA claim (CAR) vẫn hiện đủ DB.depts',
    getDeptsCheck && JSON.stringify(getDeptsCheck.claimed) === JSON.stringify(['Phòng CNTT', 'Siêu Thị Quận 1']) &&
    Array.isArray(getDeptsCheck.unclaimed) && getDeptsCheck.unclaimed.length > 1, JSON.stringify(getDeptsCheck));

  // D2: Nhóm Không Cấp VPP — thêm "Trưởng Phòng" (đúng chức danh của tp.cntt), bấm Lưu
  await multiSelectPick(page, 'vppExcludedJobTitlesMultiSelect', 'Trưởng Phòng', 'Trưởng Phòng');
  await page.click('button[data-op="saveVppExcludedJobTitles"]');
  await page.waitForTimeout(80);
  const vppExcludedAfterD2 = await page.evaluate(() => DB.vppExcludedJobTitles);
  record('D2. SPECIALPERM: thêm "Trưởng Phòng" vào Nhóm Không Cấp VPP qua UI + Lưu -> DB đúng',
    JSON.stringify(vppExcludedAfterD2) === JSON.stringify(['Trưởng Phòng']), JSON.stringify(vppExcludedAfterD2));
  const isExcludedCheck = await page.evaluate(() => typeof isUserVppExcluded === 'function'
    ? { tpExcluded: isUserVppExcluded(DB.users.find(u => u.username === 'tp.cntt')), adminExcluded: isUserVppExcluded(DB.users.find(u => u.username === 'admin')) }
    : null);
  record('D2b. SPECIALPERM business logic: isUserVppExcluded() — "tp.cntt" (Trưởng Phòng) bị loại, "admin" (Nhân viên) KHÔNG bị loại',
    isExcludedCheck && isExcludedCheck.tpExcluded === true && isExcludedCheck.adminExcluded === false, JSON.stringify(isExcludedCheck));

  // D3: Vị Trí Tham Gia Quy Trình (builder tự dựng, KHÁC 2 widget trên — dùng input trực tiếp + nút "➕
  // Thêm", xem chú thích module-admin-specialperm.js). Thêm 1 cặp CÓ ghép phòng ban + 1 cặp KHÔNG ghép
  // phòng ban (chức danh áp dụng mọi nơi, VD "Giám Đốc Siêu Thị" không cần siêu thị cụ thể).
  await page.fill('#wfPosBuilderJobTitle', 'Trưởng Phòng');
  await page.fill('#wfPosBuilderDept', 'Phòng CNTT');
  await page.click('button[data-op="addWfPositionPairFromBuilder"]');
  await page.waitForTimeout(60);
  await page.fill('#wfPosBuilderJobTitle', 'Giám Đốc Siêu Thị');
  await page.fill('#wfPosBuilderDept', '');
  await page.click('button[data-op="addWfPositionPairFromBuilder"]');
  await page.waitForTimeout(60);
  const chipsText = await page.locator('#workflowParticipatingPositionsMultiSelect [data-wfpos-chips]').innerText();
  record('D3a. SPECIALPERM: builder thêm được CẢ cặp có ghép phòng ban ("Trưởng Phòng — Phòng CNTT") LẪN cặp chỉ chức danh ("Giám Đốc Siêu Thị")',
    /Trưởng Phòng — Phòng CNTT/.test(chipsText) && /Giám Đốc Siêu Thị/.test(chipsText) && !/Giám Đốc Siêu Thị —/.test(chipsText),
    chipsText);

  await page.click('button[data-op="saveWorkflowParticipatingPositions"]');
  await page.waitForTimeout(80);
  const positionsAfterD3 = await page.evaluate(() => DB.workflowParticipatingPositions);
  record('D3b. SPECIALPERM: bấm Lưu Vị Trí Tham Gia Quy Trình -> DB có đúng 2 cặp (1 có dept, 1 dept rỗng)',
    positionsAfterD3.length === 2
      && positionsAfterD3.some(p => p.jobTitle === 'Trưởng Phòng' && p.dept === 'Phòng CNTT')
      && positionsAfterD3.some(p => p.jobTitle === 'Giám Đốc Siêu Thị' && p.dept === ''),
    JSON.stringify(positionsAfterD3));

  // D4: business logic — wfPositionPairPickerItems() (nguồn ô "Theo vị trí" ở Quy Trình & Phê Duyệt)
  // giờ phải CHỈ hiện đúng 2 cặp vừa thêm (KHÔNG còn tích chéo toàn bộ jobTitles×depts như khi rỗng).
  const pickerItemsCheck = await page.evaluate(() => typeof wfPositionPairPickerItems === 'function' ? wfPositionPairPickerItems() : null);
  record('D4. SPECIALPERM business logic: wfPositionPairPickerItems() CHỈ hiện đúng 2 cặp đã cấu hình (không tích chéo toàn bộ nữa)',
    Array.isArray(pickerItemsCheck) && pickerItemsCheck.length === 2, JSON.stringify(pickerItemsCheck));

  // D5: xoá 1 chip trước khi Lưu (KHÔNG lưu ngay) — xác nhận Lưu lần 2 phản ánh đúng còn 1 cặp
  await page.click('#workflowParticipatingPositionsMultiSelect button[data-op="removeWfPositionPairFromBuilder"]');
  await page.waitForTimeout(50);
  await page.click('button[data-op="saveWorkflowParticipatingPositions"]');
  await page.waitForTimeout(80);
  const positionsAfterD5 = await page.evaluate(() => DB.workflowParticipatingPositions);
  record('D5. SPECIALPERM: xoá 1 chip (chưa Lưu) rồi Lưu lại -> DB chỉ còn đúng 1 cặp', positionsAfterD5.length === 1, JSON.stringify(positionsAfterD5));

  // =====================================================================================
  // E) Cross-cutting: khoá tài khoản admin KHÔNG còn ảnh hưởng GROUPS/SPECIALPERM + tìm kiếm cây quyền
  // =====================================================================================
  await page.evaluate(() => { editUser(1); }); // 1 = id tài khoản "admin" đã seed ở trên
  await page.waitForTimeout(50);
  const lockCheck = await page.evaluate(() => ({
    groupsDisabledCount: document.querySelectorAll('#advWorkflowSubGroups input:disabled, #advWorkflowSubGroups select:disabled').length,
    specialPermDisabledCount: document.querySelectorAll('#advWorkflowSubSpecialPerm input:disabled, #advWorkflowSubSpecialPerm select:disabled').length,
    mixedDisabledCount: document.querySelectorAll('#mixedApprovalSection input:disabled, #mixedApprovalSection select:not([disabled]):disabled').length
  }));
  record('E1. Sửa tài khoản "admin" KHÔNG còn khoá nhầm ô nhập ở "🖋️ Nhóm Phê Duyệt Trình/HĐ" (đã dời khỏi #permFieldsContainer)',
    lockCheck.groupsDisabledCount === 0, JSON.stringify(lockCheck));
  record('E2. Sửa tài khoản "admin" KHÔNG còn khoá nhầm ô nhập ở "🧩 Nhóm Quyền Đặc Biệt" (đã dời khỏi #permFieldsContainer)',
    lockCheck.specialPermDisabledCount === 0, JSON.stringify(lockCheck));
  // Đóng form sửa admin lại (không lưu gì) để không ảnh hưởng phần còn lại của bài test.
  await page.evaluate(() => { if (typeof resetUserForm === 'function') resetUserForm(); });

  // E3: tìm kiếm cây phân quyền (Quản Trị > Phân Quyền) — nội dung "Nhóm Phê Duyệt Trình"/"Quyền Đặc
  // Biệt" đã dời hẳn khỏi cây, filterPermTree() KHÔNG được khớp nhầm text còn sót trong DOM cũ.
  await page.evaluate(async () => { await switchTab('system'); setSystemSubTab('ADMIN'); setAdminSubTab('PERMS'); });
  await page.waitForTimeout(60);
  const searchInput = page.locator('#permTreeSearch');
  const searchExists = await searchInput.count();
  let searchResultText = null;
  if (searchExists) {
    await searchInput.fill('Nhóm Phê Duyệt Trình');
    await page.waitForTimeout(80);
    searchResultText = await page.locator('#permFieldsContainer').innerText();
    await searchInput.fill('');
    await page.waitForTimeout(50);
  }
  record('E3. Cây phân quyền: tìm "Nhóm Phê Duyệt Trình" KHÔNG khớp gì trong #permFieldsContainer (đã dời hẳn ra ngoài)',
    !searchExists || !/Nhóm Phê Duyệt Trình \(Văn Bản Trình\)/.test(searchResultText || ''),
    `searchExists=${searchExists}, text=${(searchResultText || '').slice(0, 200)}`);

  // E4: expand-all/collapse-all cây quyền vẫn chạy không lỗi (setAllPermTreeNodes, nếu tồn tại)
  const expandCollapseOk = await page.evaluate(() => {
    try {
      if (typeof setAllPermTreeNodes === 'function') { setAllPermTreeNodes(true); setAllPermTreeNodes(false); }
      return true;
    } catch (e) { return String(e); }
  });
  record('E4. Mở rộng/thu gọn toàn bộ cây phân quyền (setAllPermTreeNodes) chạy không lỗi sau khi đã bớt 3 khối',
    expandCollapseOk === true, JSON.stringify(expandCollapseOk));

  // E5: không có lỗi JS/console.error nào phát sinh trong TOÀN BỘ bài test
  record('E5. KHÔNG có lỗi JS (pageerror/console.error) nào phát sinh trong toàn bộ bài test', pageErrors.length === 0, JSON.stringify(pageErrors));

  await browser.close();
  server.close();

  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} scenario(s) passed.`);
  if (failed.length) {
    console.log(`\n${failed.length} FAILED:`);
    failed.forEach(f => console.log(' - ' + f.name));
    process.exit(1);
  }
}

main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
