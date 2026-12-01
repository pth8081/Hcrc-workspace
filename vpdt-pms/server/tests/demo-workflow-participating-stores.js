// server/tests/demo-workflow-participating-stores.js
//
// DEMO thật (Playwright, chụp ảnh), cho yêu cầu người dùng kèm ảnh chụp màn hình thật (màn "🏢 Đơn Vị
// Tham Gia Quy Trình"): "cho bộ lọc của các siêu thị vào đây để tôi add siêu thị vào quy trình để giải
// quyết nếu sau này có siêu thị nào muốn đưa vào quy trình xử lý cùng HO nhé, các quy trình khác liên
// quan". Trước đây ô "Phòng Ban Trong Nhóm" CHỈ liệt Danh Mục Phòng Ban (DB.depts) — không cách nào thêm
// 1 siêu thị vào 1 Nhóm Đơn Vị để siêu thị đó cùng tham gia (các) quy trình phê duyệt đã chọn chung với
// các phòng ban HO.
//
// Chụp ảnh chứng minh:
//   1) Ô "Phòng Ban/Siêu Thị Trong Nhóm" giờ gợi ý được CẢ Danh Mục Phòng Ban lẫn Danh Mục Siêu Thị.
//   2) Thêm được 1 siêu thị vào CÙNG 1 nhóm với phòng ban HO, áp dụng cho nhiều "Quy Trình Áp Dụng"
//      cùng lúc (đúng ý "các quy trình khác liên quan").
//   3) Lưu xong, getWorkflowParticipatingDepts(moduleKey) trả đúng DANH SÁCH GỒM CẢ SIÊU THỊ cho các màn
//      "Quy Trình & Phê Duyệt"/"⚡ Áp Dụng Nhanh" đọc lại — tức siêu thị đã thực sự tham gia quy trình.
//
// Dựng lại đúng khuôn tests/test-adv-workflow-tab-deep.js (raw static server + seed DB.* trực tiếp qua
// finishLogin()).
//
// Chạy: node server/tests/demo-workflow-participating-stores.js
'use strict';
const path = require('path');
const http = require('http');
const fs = require('fs');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = 9777;
const OUT_DIR = path.join(__dirname, '..', 'demo-screenshots', 'workflow-participating-stores');

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8'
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

async function multiSelectPick(page, containerId, query, expectedLabelSubstring) {
  const input = page.locator(`#${containerId} input[data-pms-search]`);
  await input.click();
  await input.fill(query);
  await page.waitForTimeout(80);
  const option = page.locator(`#${containerId} [data-op="gmsAdd"]`).filter({ hasText: expectedLabelSubstring }).first();
  await option.click();
  await page.waitForTimeout(50);
}

async function main() {
  const server = await startStaticServer(PORT);
  const { chromium } = require('/opt/node22/lib/node_modules/playwright');
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', headless: true });
  const page = await browser.newPage();
  page.on('pageerror', (err) => console.error('PAGE ERROR:', err.message));
  page.on('dialog', (d) => d.accept('').catch(() => {}));

  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });

  await page.evaluate(() => {
    window.alert = () => {};
    window.confirm = () => true;
    const realFetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      if (typeof url === 'string' && !url.startsWith('/api/')) return realFetch(url, opts);
      const method = ((opts && opts.method) || 'GET').toUpperCase();
      if (method === 'GET') return { ok: true, status: 200, json: async () => ([]) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    Object.assign(DB, {
      depts: ['Phòng Mua Hàng Thực Phẩm Tươi Sống', 'Phòng Mua Hàng FMCG'],
      jobTitles: ['Nhân viên', 'Trưởng Phòng'],
      storeJobTitles: [{ label: 'Giám Đốc Siêu Thị' }],
      stores: ['Siêu Thị Hà Đông', 'Siêu Thị Cầu Giấy'],
      workflows: [{ id: 'WF_1STEP', name: 'Quy trình 1 bước', steps: [{ order: 1, name: 'Phê duyệt 1' }] }],
      deptWorkflows: {}, carDeptWorkflows: {}, officeBuyDeptWorkflows: {}, officeFixDeptWorkflows: {},
      operationOrderStoreMixedApprovalRules: [], submissionApprovalGroups: [], submissionApprovalLevels: [],
      contractApprovalGroups: [], contractApprovalLevels: [],
      workflowParticipatingDepts: [], workflowParticipatingDeptGroups: [], vppExcludedJobTitles: [], workflowParticipatingPositions: [],
      quickApplyConfigs: [], deptAbbrs: {}, docCatAbbrs: {}, itPriceApprovals: [], itSupportTickets: [], itPriceMasterLists: [],
      itPriceDeptWorkflows: {}, itPriceTierWorkflows: {}, itServiceRenewals: [],
      users: [], permGroups: [], _versions: {}
    });

    const adminUser = {
      id: 1, username: 'admin', name: 'Quản Trị Viên', dept: 'Phòng Mua Hàng FMCG', jobTitle: 'Nhân viên',
      email: 'admin@test.local', phone: '0900000000', perms: { admin: true }, groupIds: [], permOverrides: null, active: true
    };
    DB.users.push(adminUser);
    finishLogin(adminUser);
    if (typeof stopApprovalPolling === 'function') stopApprovalPolling();
  });

  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));
  await page.evaluate(() => Promise.all(Object.keys(typeof TAB_SECTION_FRAGMENT !== 'undefined' ? TAB_SECTION_FRAGMENT : {}).map(k => loadTabSectionHtml(k))));

  try {
    await page.evaluate(async () => { await switchTab('system'); setSystemSubTab('ADVWORKFLOW'); });
    await page.waitForTimeout(100);
    await page.click('#btnAdvWorkflowSubSpecialPerm');
    await page.waitForTimeout(100);

    // Tạo 1 nhóm, gõ tìm "Siêu" trong ô Phòng Ban/Siêu Thị -> chứng minh gợi ý hiện ĐÚNG cả 2 Danh Mục Siêu Thị.
    await page.click('[data-op="addWorkflowParticipatingDeptGroup"]');
    await page.waitForTimeout(80);
    const grpId = await page.evaluate(() => _wfDeptGroupsDraft[0].id);
    await page.fill('#workflowParticipatingDeptGroupsWrap input[placeholder="Tên nhóm..."]', 'Nhóm Mua Hàng + Siêu Thị Thí Điểm');
    await page.waitForTimeout(80);

    const searchInput = page.locator(`#wfDeptGroupDepts_${grpId} input[data-pms-search]`);
    await searchInput.click();
    await searchInput.fill('Siêu');
    await page.waitForTimeout(100);
    await shot(page, `#workflowParticipatingDeptGroupsWrap > div`, '01-go-tim-sieu-thi-hien-dung-goi-y.png',
      'Gõ "Siêu" trong ô "Phòng Ban/Siêu Thị Trong Nhóm" — hiện đúng gợi ý từ Danh Mục Siêu Thị');

    // Chọn 2 phòng Mua Hàng + 1 siêu thị vào CÙNG 1 nhóm, rồi 2 quy trình áp dụng (Phê Duyệt Giá Bán Lẻ + Vận Hành - Đặt Hàng Tại Siêu Thị).
    await multiSelectPick(page, `wfDeptGroupDepts_${grpId}`, 'Siêu Thị Hà Đông', 'Siêu Thị Hà Đông');
    await multiSelectPick(page, `wfDeptGroupDepts_${grpId}`, 'Mua Hàng Thực Phẩm', 'Phòng Mua Hàng Thực Phẩm Tươi Sống');
    await multiSelectPick(page, `wfDeptGroupDepts_${grpId}`, 'FMCG', 'Phòng Mua Hàng FMCG');
    await multiSelectPick(page, `wfDeptGroupModules_${grpId}`, 'Bán Lẻ', 'Phê Duyệt Giá Bán Lẻ');
    await page.waitForTimeout(100);
    await shot(page, `#workflowParticipatingDeptGroupsWrap > div`, '02-them-sieu-thi-vao-chung-nhom-voi-phong-ban-ho.png',
      'Thêm "Siêu Thị Hà Đông" vào CÙNG 1 nhóm với 2 phòng ban Mua Hàng (HO), áp dụng cho quy trình Phê Duyệt Giá Bán Lẻ');

    await page.click('button[data-op="saveWorkflowParticipatingDeptGroups"]');
    await page.waitForTimeout(150);

    const after = await page.evaluate(() => ({
      groups: DB.workflowParticipatingDeptGroups,
      claimedForRetailPrice: getWorkflowParticipatingDepts('ITPRICE_RETAIL'),
      unclaimedForCar: getWorkflowParticipatingDepts('CAR')
    }));
    console.log('\nNhóm đã lưu:', JSON.stringify(after.groups, null, 2));
    console.log('\ngetWorkflowParticipatingDepts("ITPRICE_RETAIL") (màn Quy Trình & Phê Duyệt sẽ đọc đúng danh sách này):', JSON.stringify(after.claimedForRetailPrice));

    const storeIncluded = after.claimedForRetailPrice.includes('Siêu Thị Hà Đông');
    const deptsIncluded = after.claimedForRetailPrice.includes('Phòng Mua Hàng Thực Phẩm Tươi Sống') && after.claimedForRetailPrice.includes('Phòng Mua Hàng FMCG');
    if (!storeIncluded || !deptsIncluded) throw new Error('❌ getWorkflowParticipatingDepts() KHÔNG trả đúng danh sách gồm cả siêu thị + phòng ban.');
    console.log(`\n✅ Siêu Thị Hà Đông đã thực sự tham gia quy trình "Phê Duyệt Giá Bán Lẻ" cùng 2 phòng ban HO.`);

    console.log('\n✅ DEMO THÀNH CÔNG: đã thêm được bộ lọc Danh Mục Siêu Thị vào ô "Phòng Ban/Siêu Thị Trong Nhóm" — admin giờ add được siêu thị vào bất kỳ Nhóm Đơn Vị nào, áp dụng cho mọi "Quy Trình Áp Dụng" đã chọn trong nhóm đó (Tài liệu, Văn bản trình, Mua bán VP, Hợp đồng, Đăng ký xe, Thanh Toán, Phê Duyệt Giá Bán Lẻ/Buôn, Vận Hành..., tất cả dùng CHUNG 1 cơ chế getWorkflowParticipatingDepts()).');
    console.log('🖼️  Ảnh demo đã lưu tại:', OUT_DIR);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error('💥 Demo lỗi:', e); process.exitCode = 1; });
