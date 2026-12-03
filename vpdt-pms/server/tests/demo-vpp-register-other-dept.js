// server/tests/demo-vpp-register-other-dept.js
//
// DEMO thật (không nằm trong bộ hồi quy tự động) cho tính năng "Đăng Ký VPP Hộ Phòng Ban Khác"
// (12/2026, theo yêu cầu người dùng: "tôi muốn đăng ký hộ phòng ban khác thì tôi xử lý ntn" + "Khi quyền
// thì tôi có được chọn quyền đăng ký vpp cho phòng nào không? phải có chọn tích một phòng hoặc nhiều
// phòng... theo kiểu dropdown searchable + multi choice") — chụp ảnh màn hình thật cho người dùng xem
// TRƯỚC khi merge.
//
// Ảnh 1-2: Cây Phân Quyền, khối "12. Văn Phòng Phẩm" — checkbox "Tất Cả Phòng Ban" + ô tìm-kiếm-gõ-chọn
//          nhiều phòng ban (renderVppRegisterOtherDeptScopeCheckboxes()), trước và sau khi admin tích
//          chọn 2 phòng cụ thể qua thao tác gõ tìm + bấm chọn THẬT (không gọi thẳng hàm JS).
// Ảnh 3-4: Form "📝 Đăng Ký" VPP — người được cấp quyền thấy thêm dropdown "Đăng ký hộ phòng ban" (mặc
//          định phòng mình), chọn sang phòng khác thì Ngân sách phòng ban còn lại hiện đúng theo phòng
//          MỚI chọn (không phải phòng của người đăng ký).
//
// Chạy: node server/tests/demo-vpp-register-other-dept.js
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { startStaticServer, createMockState, launchPage } = require('./testHarness');

const OUT_DIR = path.join(__dirname, '..', 'demo-screenshots', 'vpp-register-other-dept');
fs.mkdirSync(OUT_DIR, { recursive: true });

async function shot(page, selector, file, label) {
  await page.locator(selector).screenshot({ path: path.join(OUT_DIR, file) });
  console.log(`📸 ${label} ->`, file);
}

// ===================== PHẦN A: Cây Phân Quyền — khối "12. Văn Phòng Phẩm" =====================
async function demoPermTree() {
  const PORT = 8996;
  const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
  const PUBLIC_DIR = path.join(__dirname, '..', 'public');
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (urlPath.startsWith('/js/') || urlPath.startsWith('/fragments/')) {
      const filePath = path.join(PUBLIC_DIR, urlPath);
      if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
      return fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found: ' + urlPath); }
        const ct = urlPath.startsWith('/js/') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8';
        res.writeHead(200, { 'Content-Type': ct });
        res.end(data);
      });
    }
    fs.readFile(INDEX_HTML_PATH, (err, data) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
  });
  await new Promise((resolve, reject) => { server.on('error', reject); server.listen(PORT, '127.0.0.1', resolve); });

  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage();
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));
  await page.evaluate(() => Promise.all(Object.keys(typeof TAB_SECTION_FRAGMENT !== 'undefined' ? TAB_SECTION_FRAGMENT : {}).map(k => loadTabSectionHtml(k))));
  await page.waitForTimeout(150);
  await page.evaluate((depts) => { window.DB = window.DB || {}; DB.depts = depts; }, ['Phòng Kinh Doanh', 'Phòng Nhân Sự - Hành Chính', 'Phòng Kế Toán', 'Phòng Kỹ Thuật']);
  await page.evaluate(() => { renderVppRegisterOtherDeptScopeCheckboxes(); });

  // Mở rộng khối "12. Văn Phòng Phẩm" (cây quyền mặc định gấp gọn — <details>/<summary>).
  await page.evaluate(() => {
    const summary = [...document.querySelectorAll('.perm-tree-node summary')].find(s => s.textContent.includes('12. Văn Phòng Phẩm'));
    if (summary) summary.closest('details').open = true;
  });
  await page.waitForTimeout(100);

  const blockSelector = 'xpath=//span[contains(text(),"12. Văn Phòng Phẩm")]/ancestor::details[1]';
  await page.locator(blockSelector).scrollIntoViewIfNeeded();
  await shot(page, blockSelector, '01-cay-phan-quyen-dang-ky-ho-trong.png', 'Khối "12. Văn Phòng Phẩm" — quyền "Đăng Ký Hộ Phòng Ban Khác" mặc định chưa chọn phòng nào');

  // Thao tác THẬT: gõ tìm + bấm chọn 2 phòng (không gọi thẳng hàm JS).
  await page.fill('#pVppRegisterOtherDeptDeptContainer [data-pms-search]', 'Nhân Sự');
  await page.waitForTimeout(100);
  await page.click('#pVppRegisterOtherDeptDeptContainer [data-pms-dropdown] div:has-text("Phòng Nhân Sự - Hành Chính")');
  await page.fill('#pVppRegisterOtherDeptDeptContainer [data-pms-search]', 'Kế Toán');
  await page.waitForTimeout(100);
  await page.click('#pVppRegisterOtherDeptDeptContainer [data-pms-dropdown] div:has-text("Phòng Kế Toán")');
  await page.waitForTimeout(100);

  await shot(page, blockSelector, '02-cay-phan-quyen-dang-ky-ho-da-chon-2-phong.png', 'Admin đã tích chọn 2 phòng ("Phòng Nhân Sự - Hành Chính" + "Phòng Kế Toán") qua ô tìm-kiếm-gõ-chọn-nhiều');

  await browser.close();
  server.close();
}

// ===================== PHẦN B: Form Đăng Ký VPP — dropdown "Đăng ký hộ phòng ban" =====================
async function demoRegisterForm() {
  const PORT = 8995;
  const VPP_PERIOD = {
    id: 1, code: 'VPP-2026-12', name: 'Kỳ 12/2026', status: 'OPEN', endDate: '2099-12-31',
    catalogItems: [{ code: 'IT01', name: 'Bút bi Thiên Long', origin: 'Việt Nam', unit: 'Cái', spec: 'Hộp 10 cây', price: 5000 }],
    deptHeadcounts: { 'Phòng Kinh Doanh': 5, 'Phòng Nhân Sự - Hành Chính': 3 },
    deptBudgetRates: { 'Phòng Kinh Doanh': 100000, 'Phòng Nhân Sự - Hành Chính': 100000 }
  };
  const USER = {
    username: 'nv_dachoho', name: 'Nguyễn Văn Được Uỷ Quyền', dept: 'Phòng Kinh Doanh', jobTitle: 'Nhân viên', active: true, totpEnabled: true,
    perms: { vppRegisterCreate: true, vppRegisterOtherDept: { depts: ['Phòng Nhân Sự - Hành Chính'] } }
  };
  const state = createMockState({
    depts: ['Phòng Kinh Doanh', 'Phòng Nhân Sự - Hành Chính'],
    stores: [],
    users: [USER],
    vppPeriods: [VPP_PERIOD],
    vppRegistrations: [],
    vppExcludedJobTitles: []
  });
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  await page.setViewportSize({ width: 1000, height: 750 });

  // Mock GET /api/vpp/dept-budget-status/:periodId?dept=... — testHarness.js launchPage() đã tự
  // MONKEY-PATCH hẳn window.fetch trong trang (xem launchPage(), không phải network thật) nên
  // page.route() của Playwright KHÔNG chặn được (fetch không bao giờ chạm tới network layer) — phải tự
  // bọc THÊM 1 lớp window.fetch ngay trong trang, chỉ xử lý riêng URL này rồi gọi lại fetch gốc cho mọi
  // URL khác. Trả số khác nhau tuỳ dept để demo rõ ràng ngân sách hiện ĐÚNG theo phòng đang chọn trên
  // dropdown, không phải phòng của người đăng ký.
  await page.evaluate((cfg) => {
    const originalFetch = window.fetch;
    window.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes('/api/vpp/dept-budget-status/')) {
        const parsed = new URL(u, 'http://x');
        const dept = parsed.searchParams.get('dept') || cfg.ownDept;
        const rate = cfg.deptBudgetRates[dept] || 0;
        const headcount = cfg.deptHeadcounts[dept] || 0;
        const totalBudget = rate * headcount;
        return new Response(JSON.stringify({ dept, rate, headcount, totalBudget, used: 0, remaining: totalBudget }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(url, opts);
    };
  }, { ownDept: USER.dept, deptBudgetRates: VPP_PERIOD.deptBudgetRates, deptHeadcounts: VPP_PERIOD.deptHeadcounts });

  try {
    await page.evaluate(async (u) => { await proceedAfterAuth(u); }, USER);
    await page.evaluate(() => { switchTab('vpp'); setVppSubTab('REGISTER'); });
    await page.waitForTimeout(200);

    const formSelector = '#vppSubRegister .bg-orange-50';
    await page.locator(formSelector).scrollIntoViewIfNeeded();
    await shot(page, formSelector, '03-form-dang-ky-co-dropdown-dang-ky-ho.png', 'Form "📝 Đăng Ký" — thấy thêm ô "Đăng ký hộ phòng ban" (mặc định = phòng mình), vì được cấp quyền đăng ký hộ "Phòng Nhân Sự - Hành Chính"');

    // Chọn kỳ đăng ký trước (để hiện khung ngân sách), rồi đổi dept sang phòng được uỷ quyền.
    await page.selectOption('#vppRegPeriodSelect', String(VPP_PERIOD.id));
    await page.waitForTimeout(250);
    await page.selectOption('#vppRegDeptSelect', 'Phòng Nhân Sự - Hành Chính');
    await page.waitForTimeout(250);

    await page.locator(formSelector).scrollIntoViewIfNeeded();
    await shot(page, formSelector, '04-doi-sang-phong-khac-ngan-sach-tu-doi-theo.png', 'Đổi sang "Phòng Nhân Sự - Hành Chính" — Ngân sách phòng ban còn lại tự cập nhật ĐÚNG theo phòng mới chọn (300.000đ = 3 người × 100.000đ), không phải phòng của người đăng ký');
  } finally {
    await browser.close();
    server.close();
  }
}

(async () => {
  await demoPermTree();
  await demoRegisterForm();
  console.log('\n✅ Xong — ảnh demo nằm ở:', OUT_DIR);
})().catch((e) => { console.error('FATAL:', e); process.exit(1); });
