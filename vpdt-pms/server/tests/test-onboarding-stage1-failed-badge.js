// server/tests/test-onboarding-stage1-failed-badge.js
//
// Regression test cho lỗi ĐÃ VÁ (12/2026, phát hiện khi tự chụp demo tính năng "đánh giá Hoàn Thành/
// Không Hoàn Thành GĐ1" mới): onboardingStageBadgeHTML()/computeOnboardingMilestones() trước đây CHỈ
// biết 2 trạng thái cho Giai đoạn 1/2 (null hoặc 'CONFIRMED') — khi thêm trạng thái MỚI 'FAILED' (Không
// Hoàn Thành, chỉ áp dụng cho GĐ1 có gán "Lớp Học Tham Chiếu"), onboardingMilestoneStatus() coi
// `stage1Result != null` là "đã xong" và rơi vào nhãn TRUNG TÍNH "Hoàn thành" — hiển thị SAI HẲN ý nghĩa
// (badge nói "Hoàn thành" trong khi dữ liệu thật là Không Hoàn Thành). Đã vá ở 3 nơi: badge bảng Phân
// Công (onboardingStageBadgeHTML), thẻ "Lộ Trình Tân Binh Của Tôi" (renderMyOnboardingCardHTML), và sheet
// "Báo cáo Tân Binh" trong Báo Cáo Đào Tạo Tổng Hợp (computeTrainingReportFull).
//
// Chạy: node server/tests/test-onboarding-stage1-failed-badge.js
'use strict';
const path = require('path');
const http = require('http');
const fs = require('fs');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = 8959;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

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
  let results = [];
  let pageErrors = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('console', (msg) => { if (msg.type() === 'error') pageErrors.push(msg.text()); });
    await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'load' });
    await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));

    results = await page.evaluate(() => {
      const out = [];
      function check(name, cond, detail) { out.push({ name, pass: !!cond, detail: cond ? '' : (detail !== undefined ? JSON.stringify(detail) : '') }); }

      Object.assign(DB, { onboardingPaths: [], trainingClasses: [], trainingRegistrations: [], trainingDocuments: [] });

      // ---- 1) onboardingStageBadgeHTML() — badge bảng Phân Công ----
      const progressConfirmed = { stage1Result: 'CONFIRMED' };
      const progressFailed = { stage1Result: 'FAILED' };
      const progressPending = { stage1Result: null };
      const htmlConfirmed = onboardingStageBadgeHTML(1, progressConfirmed, null);
      const htmlFailed = onboardingStageBadgeHTML(1, progressFailed, null);
      const htmlPending = onboardingStageBadgeHTML(1, progressPending, null);
      check('onboardingStageBadgeHTML: GĐ1 CONFIRMED -> "Đã xác nhận"', htmlConfirmed.includes('Đã xác nhận'), htmlConfirmed);
      check('onboardingStageBadgeHTML: GĐ1 FAILED -> phải hiện "Không hoàn thành", KHÔNG được hiện "Hoàn thành"', htmlFailed.includes('Không hoàn thành') && !/>Hoàn thành</.test(htmlFailed), htmlFailed);
      check('onboardingStageBadgeHTML: GĐ1 null (chưa làm gì) -> không hiện "Không hoàn thành" (phải phân biệt được với FAILED)', !htmlPending.includes('Không hoàn thành'), htmlPending);

      // ---- 2) renderMyOnboardingCardHTML() — thẻ "Lộ Trình Tân Binh Của Tôi" ----
      const path1 = { id: 1, name: 'Lộ trình X', stage1Criteria: 'Nội dung GĐ1', stage2Criteria: 'Nội dung GĐ2', stage3Criteria: '' };
      DB.onboardingPaths = [path1];
      const cardFailed = renderMyOnboardingCardHTML({ id: 1, pathId: 1, startDate: '2026-12-01', stage1Result: 'FAILED', stage2Result: null, stage3Evaluation: null, certificateIssued: false });
      const cardPending = renderMyOnboardingCardHTML({ id: 2, pathId: 1, startDate: '2026-12-01', stage1Result: null, stage2Result: null, stage3Evaluation: null, certificateIssued: false });
      check('renderMyOnboardingCardHTML: GĐ1 FAILED -> nhân viên phải thấy rõ "CHƯA hoàn thành", không bị lẫn với "chưa đánh giá"', cardFailed.includes('CHƯA hoàn thành'), cardFailed);
      check('renderMyOnboardingCardHTML: GĐ1 null -> KHÔNG hiện nhãn "CHƯA hoàn thành" (phải phân biệt được với FAILED thật)', !cardPending.includes('CHƯA hoàn thành'), cardPending);

      // ---- 3) computeTrainingReportFull() — sheet "Báo cáo Tân Binh" (full.tanBinhRows) ----
      DB.onboardingProgress = [
        { id: 1, employeeName: 'NV A', pathName: 'Lộ trình X', startDate: '2026-12-01', stage1Result: 'FAILED', stage1ConfirmedAt: '01/12/2026', stage2Result: null, stage3Evaluation: null, certificateIssued: false },
        { id: 2, employeeName: 'NV B', pathName: 'Lộ trình X', startDate: '2026-12-01', stage1Result: 'CONFIRMED', stage1ConfirmedAt: '02/12/2026', stage2Result: null, stage3Evaluation: null, certificateIssued: false }
      ];
      DB.trainingClasses = [];
      const full = computeTrainingReportFull(2026);
      const tanBinhRows = full.tanBinhRows;
      const rowFailed = tanBinhRows.find(r => r.employeeName === 'NV A');
      const rowConfirmed = tanBinhRows.find(r => r.employeeName === 'NV B');
      check('Báo cáo Tân Binh: GĐ1 FAILED -> cell phải ghi "Không hoàn thành", KHÔNG được ghi "Chưa xác nhận" (sai sự thật)', rowFailed && rowFailed.stage1.includes('Không hoàn thành'), rowFailed);
      check('Báo cáo Tân Binh: GĐ1 CONFIRMED vẫn đúng như cũ (không bị ảnh hưởng)', rowConfirmed && rowConfirmed.stage1.includes('Đã xác nhận'), rowConfirmed);

      // ---- 4) onboardingLinkedClassResultHintHTML() — hiện kèm điểm số bài thi thật (12/2026) ----
      const linkedPath = { id: 2, linkedClassId: 201 };
      DB.trainingClasses = [{ id: 201, title: 'Lớp Tân Binh Tháng 12', mode: 'OFFLINE', sessionState: 'ENDED' }];
      DB.trainingRegistrations = [
        { id: 1, classId: 201, creator: 'nv.hoang', result: 'PASSED', score: 9 },
        { id: 2, classId: 201, creator: 'nv.chu', result: 'FAILED', score: 4 },
        { id: 3, classId: 201, creator: 'nv.khong-diem', result: 'PASSED', score: null },
        { id: 4, classId: 201, creator: 'nv.dang-hoc', result: 'REGISTERED', score: null }
      ];
      const hintPassedWithScore = onboardingLinkedClassResultHintHTML({ employeeUsername: 'nv.hoang' }, linkedPath);
      const hintFailedWithScore = onboardingLinkedClassResultHintHTML({ employeeUsername: 'nv.chu' }, linkedPath);
      const hintNoScore = onboardingLinkedClassResultHintHTML({ employeeUsername: 'nv.khong-diem' }, linkedPath);
      const hintStillStudying = onboardingLinkedClassResultHintHTML({ employeeUsername: 'nv.dang-hoc' }, linkedPath);
      check('onboardingLinkedClassResultHintHTML: Đạt + có điểm -> phải hiện "— 9 điểm"', hintPassedWithScore.includes('— 9 điểm'), hintPassedWithScore);
      check('onboardingLinkedClassResultHintHTML: Không đạt + có điểm -> phải hiện "— 4 điểm" (không chỉ Đạt/Không đạt suông)', hintFailedWithScore.includes('— 4 điểm'), hintFailedWithScore);
      check('onboardingLinkedClassResultHintHTML: đã có kết quả nhưng KHÔNG có điểm (null) -> KHÔNG hiện "điểm" thừa', !hintNoScore.includes('điểm'), hintNoScore);
      check('onboardingLinkedClassResultHintHTML: đang học/chưa thi xong -> KHÔNG hiện điểm (dù DB có field score null)', !hintStillStudying.includes('điểm'), hintStillStudying);

      return out;
    });

    if (pageErrors.length) {
      console.log('\n--- Page errors captured (informational, not counted as failure) ---');
      pageErrors.forEach(e => console.log(e));
    }
  } finally {
    await browser.close();
    server.close();
  }

  let passed = 0, failed = 0;
  results.forEach(r => {
    if (r.pass) { passed++; console.log(`PASS  ${r.name}`); }
    else { failed++; console.error(`FAIL  ${r.name}\n      ${r.detail}`); }
  });
  console.log('');
  console.log(`test-onboarding-stage1-failed-badge.js: ${passed}/${passed + failed} scenarios passed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(err => { console.error(err); process.exitCode = 1; });
