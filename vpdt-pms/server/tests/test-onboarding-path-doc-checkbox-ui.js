'use strict';
// Regression test cho lỗi đã vá (12/2026): "Tài Liệu Đào Tạo Đính Kèm" (Giai đoạn 1/2 của Lộ Trình Đào
// Tạo Tân Binh, #opStage1DocIds/#opStage2DocIds) trước đây là <select multiple> — người dùng phải giữ
// phím Ctrl mới chọn được nhiều tài liệu, rất khó dùng trên thực tế (báo cáo người dùng 12/2026, kèm
// ảnh chụp màn hình). Đã đổi sang danh sách checkbox (1 dòng/tài liệu, 1 ô tích chọn riêng) — người dùng
// chỉ cần CLICK LẦN LƯỢT từng dòng, không cần giữ phím gì cả.
//
// Không có backend SQL Server thật trong môi trường này — serve public/ tĩnh, boot Chromium thật
// (Playwright), set thẳng DB/currentUser rồi gọi ĐÚNG hàm sản xuất thật qua setTrainingLmsTab('ONBOARDING')
// (mirror tests/test-forms-batch4.js) — không giả lập lại logic render ở ngoài.
//
// Kịch bản:
//   1. #opStage1DocIds/#opStage2DocIds không còn là <select> — là <div> chứa <input type="checkbox">.
//   2. CLICK THẬT (Playwright .click(), KHÔNG giữ Ctrl/Shift) lần lượt 2 checkbox khác nhau trong
//      #opStage1DocIds -> cả 2 đều checked cùng lúc (không bị checkbox trước đó tự bỏ chọn).
//   3. submitOnboardingPath() (qua collectOnboardingPathDocIds()) đọc đúng cả 2 docId đã tích ở GĐ1, và
//      KHÔNG lẫn sang GĐ2 (2 khối độc lập).
//   4. openEditOnboardingPath() với 1 lộ trình có sẵn stage1DocIds -> đúng checkbox tương ứng hiện
//      checked= true, các checkbox khác không bị ảnh hưởng.
//   5. "↺ Làm Mới" (resetOnboardingPathForm -> cancelEditOnboardingPath -> form.reset()) trả tất cả
//      checkbox về lại unchecked.
//
// Run: node server/tests/test-onboarding-path-doc-checkbox-ui.js

const path = require('path');
const http = require('http');
const fs = require('fs');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = 8956;

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm'
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent(req.url.split('?')[0]);
      if (urlPath === '/') urlPath = '/index.html';
      const filePath = path.join(PUBLIC_DIR, urlPath);
      if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(PORT, () => resolve(server));
  });
}

async function main() {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  let results;
  let pageErrors = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('console', (msg) => { if (msg.type() === 'error') pageErrors.push(msg.text()); });

    await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'load' });

    await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));
    await page.evaluate(() => Promise.all(Object.keys(typeof TAB_SECTION_FRAGMENT !== 'undefined' ? TAB_SECTION_FRAGMENT : {}).map(k => loadTabSectionHtml(k))));

    const setupResult = await page.evaluate(async () => {
      window.alert = () => {};
      window.confirm = () => true;
      window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, version: 'v' + Date.now() }) });

      Object.assign(DB, {
        depts: ['Siêu thị A'], cats: [], stores: [], jobTitles: ['Nhân Viên'],
        submissionTypes: [], contractTypes: [], carTypes: [],
        licenseTypes: [], itTicketCategories: [], trainingCategories: ['Hội nhập'],
        trainingClasses: [], trainingTests: [], trainingCourses: [], trainingPlans: [],
        trainingDocuments: [
          { id: 9301, category: 'Nội quy', title: 'Quy định Công ty HCRC' },
          { id: 9302, category: 'Kỹ năng', title: 'Bán hàng cơ bản' },
          { id: 9303, category: 'An toàn', title: 'Phòng cháy chữa cháy' }
        ],
        careerPaths: [],
        onboardingPaths: [{
          id: 9401, name: 'Lộ trình mẫu', stage1Criteria: 'Hội nhập', stage2Criteria: 'Nghiệp vụ', stage3Criteria: '',
          stage1DocIds: [9301, 9303], stage2DocIds: [9302], linkedClassId: null
        }],
        onboardingProgress: [], formTemplates: {}, systemLogs: [], users: []
      });
      currentUser = { username: 'hr1', name: 'Cán Bộ Nhân Sự', dept: 'Hành Chính', perms: { trainingManage: true } };
      await switchTab('internal');
      setInternalSubTab('TRAINING');
      setTrainingLmsTab('ONBOARDING');
      return { ok: true };
    });
    if (!setupResult.ok) throw new Error('setup thất bại');

    // 1) Không còn <select>, là <div> chứa input checkbox
    const kindCheck = await page.evaluate(() => {
      const s1 = document.getElementById('opStage1DocIds');
      const s2 = document.getElementById('opStage2DocIds');
      return {
        s1Tag: s1.tagName, s2Tag: s2.tagName,
        s1CheckboxCount: s1.querySelectorAll('input[type="checkbox"]').length,
        s2CheckboxCount: s2.querySelectorAll('input[type="checkbox"]').length,
        s1OptionCount: s1.querySelectorAll('option').length
      };
    });

    // 2) Click thật lần lượt 2 checkbox KHÁC NHAU trong #opStage1DocIds, KHÔNG giữ Ctrl/Shift
    await page.click('#opStage1DocIds input[type="checkbox"][value="9301"]');
    await page.click('#opStage1DocIds input[type="checkbox"][value="9303"]');
    const afterClickCheck = await page.evaluate(() => {
      const checked = (sel) => document.querySelector(sel)?.checked;
      return {
        doc9301: checked('#opStage1DocIds input[value="9301"]'),
        doc9302InStage1: checked('#opStage1DocIds input[value="9302"]'), // không click -> vẫn false
        doc9303: checked('#opStage1DocIds input[value="9303"]'),
        stage2Untouched: document.querySelectorAll('#opStage2DocIds input[type="checkbox"]:checked').length
      };
    });

    // 3) Điền các field bắt buộc còn lại của form rồi gọi submitOnboardingPath() thật, xác nhận payload
    //    gửi lên đúng docIds đã tích (chặn fetch thật ở /api/create để đọc payload mà không cần backend).
    const submitCheck = await page.evaluate(async () => {
      document.getElementById('opName').value = 'Lộ trình test checkbox';
      document.getElementById('opStage1Criteria').value = 'Nội dung GĐ1';
      document.getElementById('opStage2Criteria').value = 'Nội dung GĐ2';
      let capturedPayload = null;
      const realCallCreateAction = window.callCreateAction;
      window.callCreateAction = async (collectionKey, payload) => {
        capturedPayload = payload;
        return { item: { id: 9999, ...payload } };
      };
      try {
        await submitOnboardingPath({ preventDefault() {} });
      } finally {
        window.callCreateAction = realCallCreateAction;
      }
      return capturedPayload;
    });

    // 4) Mở Sửa 1 lộ trình có sẵn stage1DocIds=[9301,9303] -> đúng 2 checkbox đó tự hiện checked
    const editCheck = await page.evaluate(() => {
      openEditOnboardingPath(9401);
      const checked = (sel) => document.querySelector(sel)?.checked;
      return {
        doc9301: checked('#opStage1DocIds input[value="9301"]'),
        doc9302InStage1: checked('#opStage1DocIds input[value="9302"]'),
        doc9303: checked('#opStage1DocIds input[value="9303"]'),
        stage2Doc9302: checked('#opStage2DocIds input[value="9302"]'),
        stage2Doc9301: checked('#opStage2DocIds input[value="9301"]')
      };
    });

    // 5) "↺ Làm Mới" (cancelEditOnboardingPath -> form.reset()) trả checkbox về lại unchecked
    const resetCheck = await page.evaluate(() => {
      cancelEditOnboardingPath();
      return {
        anyChecked: document.querySelectorAll('#onboardingPathForm input[type="checkbox"]:checked').length
      };
    });

    results = [];
    function check(name, cond, detail) { results.push({ name, pass: !!cond, detail: cond ? '' : (detail || '') }); }

    check('#opStage1DocIds không còn là <select> (là <div>)', kindCheck.s1Tag === 'DIV', kindCheck.s1Tag);
    check('#opStage2DocIds không còn là <select> (là <div>)', kindCheck.s2Tag === 'DIV', kindCheck.s2Tag);
    check('#opStage1DocIds chứa đúng 3 checkbox (1/tài liệu)', kindCheck.s1CheckboxCount === 3, kindCheck.s1CheckboxCount);
    check('#opStage2DocIds chứa đúng 3 checkbox (1/tài liệu)', kindCheck.s2CheckboxCount === 3, kindCheck.s2CheckboxCount);
    check('#opStage1DocIds không còn <option> nào', kindCheck.s1OptionCount === 0, kindCheck.s1OptionCount);

    check('Click lần lượt (không giữ Ctrl) -> checkbox 9301 được tích', afterClickCheck.doc9301 === true, JSON.stringify(afterClickCheck));
    check('Click lần lượt (không giữ Ctrl) -> checkbox 9303 vẫn tích (không tự bỏ chọn 9301)', afterClickCheck.doc9303 === true, JSON.stringify(afterClickCheck));
    check('Checkbox 9302 (không click) vẫn chưa tích', afterClickCheck.doc9302InStage1 === false, JSON.stringify(afterClickCheck));
    check('GĐ2 không bị ảnh hưởng bởi thao tác tích chọn ở GĐ1', afterClickCheck.stage2Untouched === 0, afterClickCheck.stage2Untouched);

    check('submitOnboardingPath() gửi đúng stage1DocIds=[9301,9303] (thứ tự không quan trọng)',
      submitCheck && Array.isArray(submitCheck.stage1DocIds) &&
      submitCheck.stage1DocIds.length === 2 && submitCheck.stage1DocIds.includes(9301) && submitCheck.stage1DocIds.includes(9303),
      JSON.stringify(submitCheck));
    check('submitOnboardingPath() gửi stage2DocIds rỗng (không click gì ở GĐ2)',
      submitCheck && Array.isArray(submitCheck.stage2DocIds) && submitCheck.stage2DocIds.length === 0,
      JSON.stringify(submitCheck));

    check('Mở Sửa lộ trình 9401 -> checkbox 9301 (có trong stage1DocIds) tự hiện checked', editCheck.doc9301 === true, JSON.stringify(editCheck));
    check('Mở Sửa lộ trình 9401 -> checkbox 9303 (có trong stage1DocIds) tự hiện checked', editCheck.doc9303 === true, JSON.stringify(editCheck));
    check('Mở Sửa lộ trình 9401 -> checkbox 9302 (KHÔNG có trong stage1DocIds) KHÔNG checked', editCheck.doc9302InStage1 === false, JSON.stringify(editCheck));
    check('Mở Sửa lộ trình 9401 -> GĐ2 checkbox 9302 (có trong stage2DocIds) tự hiện checked', editCheck.stage2Doc9302 === true, JSON.stringify(editCheck));
    check('Mở Sửa lộ trình 9401 -> GĐ2 checkbox 9301 (KHÔNG có trong stage2DocIds) KHÔNG checked', editCheck.stage2Doc9301 === false, JSON.stringify(editCheck));

    check('"↺ Làm Mới" trả toàn bộ checkbox về unchecked', resetCheck.anyChecked === 0, resetCheck.anyChecked);
  } finally {
    await browser.close();
    server.close();
  }

  let passed = 0, failed = 0;
  results.forEach(r => {
    if (r.pass) { passed++; console.log(`PASS  ${r.name}`); }
    else { failed++; console.error(`FAIL  ${r.name}\n      ${r.detail}`); }
  });
  if (pageErrors.length) {
    console.log('\n--- Page errors captured (informational, not counted as failure — xem test-forms-batch4.js) ---');
    pageErrors.forEach(e => console.log(e));
  }
  console.log('');
  console.log(`test-onboarding-path-doc-checkbox-ui.js: ${passed}/${passed + failed} scenarios passed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(err => { console.error(err); process.exitCode = 1; });
