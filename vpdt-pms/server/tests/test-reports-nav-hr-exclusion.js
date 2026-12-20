#!/usr/bin/env node
'use strict';

// ==========================================================================
// Regression test (12/2026): isReportKeyVisible() (module-baocaoquantri.js) MỞ RỘNG reportViewAll/
// reportExtraKeys ra 24 key KHÔNG thuộc Nhân Sự (xem routes/reports.js REPORT_CROSS_VIEW_OPEN_COLLECTIONS)
// — nhưng theo yêu cầu TRỰC TIẾP người dùng, CỐ Ý LOẠI TRỪ TOÀN BỘ nhóm Nhân Sự khỏi cơ chế bỏ-qua-quyền
// này (REPORT_VIEWALL_EXCLUDED_KEYS) — dù reportViewAll=true, nav vẫn PHẢI ẨN các mục Nhân Sự nếu
// người đó không có đúng quyền module gốc (tránh "nút hiện nhưng bấm không được" — dữ liệu thật ở
// routes/reports.js cũng CHẶN đúng y hệt, xem test-reports-crossview-expansion.js).
//
// Chạy: node server/tests/test-reports-nav-hr-exclusion.js
// ==========================================================================

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = 8998;

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath.startsWith('/js/') || urlPath.startsWith('/fragments/')) {
        const filePath = path.join(PUBLIC_DIR, urlPath);
        if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
        return fs.readFile(filePath, (err, data) => {
          if (err) { res.writeHead(404); return res.end('Not found: ' + urlPath); }
          const ext = path.extname(filePath).toLowerCase();
          const mime = ext === '.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8';
          res.writeHead(200, { 'Content-Type': mime });
          res.end(data);
        });
      }
      fs.readFile(INDEX_HTML_PATH, (err, data) => {
        if (err) { res.writeHead(500); res.end(String(err)); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  if (pass) console.log(`PASS: ${name}`);
  else console.log(`FAIL: ${name}${detail ? ' -- ' + detail : ''}`);
}
async function scenario(name, fn) {
  try { await fn(); record(name, true); }
  catch (e) { record(name, false, 'threw: ' + (e && e.message ? e.message : String(e))); }
}

function checkKey(page, user, key) {
  return page.evaluate(({ u, k }) => {
    currentUser = u;
    return isReportKeyVisible(k);
  }, { u: user, k: key });
}

(async () => {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage();
  page.on('dialog', d => d.dismiss().catch(() => {}));
  const jsErrors = [];
  page.on('pageerror', e => jsErrors.push(String(e)));

  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));
  await page.waitForTimeout(150);

  try {
    const HR_KEYS = [
      'trainingClasses', 'trainingRegistrations', 'trainingTests', 'trainingTestSubmissions',
      'trainingCourses', 'trainingPlans', 'recruitmentJobs', 'recruitmentReferrals',
      'careerPaths', 'careerPathConfirmations', 'onboardingPaths', 'onboardingProgress',
      'hr', 'hrLifecycle', 'leaveRequest', 'shiftSwapRequest'
    ];
    const NON_HR_SAMPLE_KEYS = ['doc', 'contract', 'car', 'budget', 'vanHanh', 'uniform', 'stocktakeSessions'];

    // hasModuleAccess() (core.js) mặc định MỞ (opt-OUT) khi perms.moduleAccess không khai báo key đó —
    // PHẢI khai báo moduleAccess={[key]: false} TƯỜNG MINH mới thực sự kiểm tra đúng nhánh fallback
    // "hasModuleAccess(currentUser, key)" ở cuối isReportKeyVisible(), không để mặc định "mở sẵn" làm
    // sai lệch ý nghĩa test (isReportKeyVisible() dùng THẲNG key nav — VD 'hr'/'hrLifecycle'/
    // 'trainingClasses' — làm moduleKey cho hasModuleAccess(), KHÁC hẳn namespace moduleAccessKey phía
    // SERVER ở COLLECTION_TO_MODULE_ACCESS_KEY/routes/reports.js, vốn dùng chung 'internal' cho nhiều
    // collection Nhân Sự — 2 namespace độc lập, không trộn lẫn).
    for (const key of HR_KEYS) {
      await scenario(`NHÓM NHÂN SỰ "${key}": reportViewAll=true + moduleAccess.${key}=false -> vẫn ẨN (loại trừ đúng theo yêu cầu người dùng)`, async () => {
        const visible = await checkKey(page, { username: 'ql.baocaotonghop', perms: { reportViewAll: true, moduleAccess: { [key]: false } } }, key);
        if (visible) throw new Error(`Kỳ vọng ẨN mục "${key}" dù có reportViewAll (Nhân Sự phải loại trừ), thực tế HIỆN`);
      });
    }

    await scenario('NHÓM NHÂN SỰ: reportExtraKeys chứa thẳng key Nhân Sự (VD "hrLifecycle") + moduleAccess.hrLifecycle=false -> vẫn ẨN (reportExtraKeys cũng bị loại trừ như reportViewAll)', async () => {
      const visible = await checkKey(page, { username: 'ql.extra', perms: { moduleAccess: { hrLifecycle: false } }, reportExtraKeys: ['hrLifecycle'] }, 'hrLifecycle');
      if (visible) throw new Error('Kỳ vọng ẨN dù reportExtraKeys chứa đúng key Nhân Sự, thực tế HIỆN');
    });

    for (const key of NON_HR_SAMPLE_KEYS) {
      await scenario(`KHÔNG thuộc Nhân Sự "${key}": reportViewAll=true -> THẤY mục (đúng mục tiêu mở rộng đợt này)`, async () => {
        const visible = await checkKey(page, { username: 'ql.baocaotonghop', perms: { reportViewAll: true } }, key);
        if (!visible) throw new Error(`Kỳ vọng HIỆN mục "${key}" khi có reportViewAll, thực tế ẨN`);
      });
    }

    await scenario('Người KHÔNG có reportViewAll/reportExtraKeys lẫn quyền module Nhân Sự thật -> vẫn ẨN như trước (hành vi gốc không đổi)', async () => {
      const visible = await checkKey(page, { username: 'nv.thuong', perms: { moduleAccess: { trainingClasses: false } } }, 'trainingClasses');
      if (visible) throw new Error('Kỳ vọng ẨN cho user hoàn toàn không liên quan, thực tế HIỆN');
    });

    await scenario('admin:true -> vẫn THẤY mọi mục kể cả Nhân Sự (hasModuleAccess() admin-bypass ở nhánh fallback cuối cùng, không đổi)', async () => {
      const visible = await checkKey(page, { username: 'root', perms: { admin: true } }, 'trainingClasses');
      if (!visible) throw new Error('Kỳ vọng HIỆN cho admin, thực tế ẨN');
    });

    await scenario('Không có lỗi JS (pageerror) nào phát sinh trong suốt bài test', () => {
      if (jsErrors.length) throw new Error(jsErrors.join(' | '));
    });
  } finally {
    await browser.close();
    await server.close();
  }

  const passed = results.filter(r => r.pass).length;
  const failed = results.filter(r => !r.pass).length;
  console.log(failed ? `\n${passed} passed, ${failed} FAILED` : `\n${passed} passed, 0 failed`);
  if (failed > 0) process.exitCode = 1;
})();
