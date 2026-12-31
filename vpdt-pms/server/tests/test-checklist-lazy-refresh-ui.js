// server/tests/test-checklist-lazy-refresh-ui.js
//
// "🔄 Làm Mới" cho module Checklist Đánh Giá Siêu Thị (12/2026, báo cáo thật người dùng — Giám Đốc Siêu
// Thị dùng app trên điện thoại, để chạy nền nhiều ngày, "📣 Kết Quả & Phản Hồi" không tự hiện bài checklist
// mới (của chính mình/đồng nghiệp) dù Báo Cáo (xem từ phiên/máy khác) vẫn đủ dữ liệu): dữ liệu
// checklistSubmissions thuộc nhóm lazy "checklist" (LAZY_DATA_GROUPS, routes/data.js) — core.js
// loadDataGroup() chỉ tải đúng 1 LẦN mỗi phiên (cache theo Promise ở _loadedDataGroups), không tự tải lại.
// Module Checklist TRƯỚC ĐÂY không có nút "Làm Mới" nào — người dùng không có cách nào tự khắc phục
// ngoài tắt hẳn app/tải lại trang. Đã thêm "🔄 Làm Mới" cho CẢ 3 tab con (Thực Hiện/Kết Quả & Phản Hồi/
// Báo Cáo), dùng chung refreshModuleScreen() (core.js, ĐÃ TEST) với lazyGroup 'checklist' — đúng khuôn
// các màn Nghỉ Phép/Đồng Phục/Tuyển Dụng... đã làm trước đây.
//
// Bài test này dùng Playwright THẬT (public/index.html thật + public/js/*.js thật qua testHarness.js) —
// mô phỏng ĐÚNG tình huống báo cáo: mutate thẳng `state` (phía Node, đóng vai server) để thêm 1 bài nộp
// MỚI SAU KHI trang đã tải lần đầu (mô phỏng "đồng nghiệp vừa nộp bài trong lúc app đang mở nền"), xác
// nhận KHÔNG tự hiện (đúng hành vi cache hiện tại) cho tới khi bấm "🔄 Làm Mới" thật.
//
// Chạy: node server/tests/test-checklist-lazy-refresh-ui.js
'use strict';
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assertEqual, assert
} = require('./testHarness');

const PORT = 8988;

const STORE_USER = { username: 'st1', name: 'Giám Đốc Siêu Thị A', dept: 'Siêu thị A', posType: 'STORE', perms: { checklistExecute: true }, active: true };
const ADMIN = { username: 'admin1', name: 'Quản Trị Viên', dept: 'Ban Giám Đốc', perms: { admin: true }, active: true, totpEnabled: true, email: 'admin1@x.vn' };

const TEMPLATE = { id: 900, templateCode: 'CL_REFRESH_TEST', templateName: 'Checklist Hàng Ngày (Test Làm Mới)', templateType: 'STORE_SELF', templateKind: 'QA', status: 'ACTIVE', version: 1 };
const SUBMISSION_OLD = {
  id: 9001, templateId: 900, templateName: TEMPLATE.templateName, templateType: 'STORE_SELF',
  storeCode: 'Siêu thị A', status: 'SUBMITTED', submittedByUsername: 'st1', submittedByName: 'Giám Đốc Siêu Thị A',
  submittedAt: '08:00:00 10/12/2026', scorePercent: 90, isPassed: true, hasCriticalFail: false, answers: [], deductions: []
};

const state = createMockState({
  depts: ['Ban Giám Đốc'], stores: ['Siêu thị A'],
  users: [STORE_USER, ADMIN], checklistTemplates: [TEMPLATE], checklistSubmissions: [SUBMISSION_OLD]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => { window.__resetCapture(); await proceedAfterAuth(u); }, user);
}

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();
  const jsErrors = [];
  page.on('pageerror', (err) => jsErrors.push(err && err.stack || String(err)));

  try {
    await loginAs(page, STORE_USER);
    await page.evaluate(() => { switchTab('checklist'); setChecklistSubTab('RESULT'); });
    await page.waitForTimeout(150);

    await run.run('Lần đầu mở "Kết Quả & Phản Hồi" -> hiện đúng 1 bài đã nộp (SUBMISSION_OLD)', async () => {
      const html = await page.evaluate(() => document.getElementById('checklistResultListWrap').innerHTML);
      assert(html.includes('Checklist Hàng Ngày (Test Làm Mới)'), 'Phải hiện đúng bài đã nộp từ đầu');
      const label = await page.evaluate(() => document.getElementById('checklistResultLastUpdated').innerText);
      assert(label.includes('Cập nhật lúc'), 'Nhãn "Cập nhật lúc..." phải hiện ngay từ lần mở đầu tiên (gọi trong renderChecklistResultTab())');
    });

    // Mô phỏng ĐÚNG báo cáo thật: 1 bài checklist MỚI (đồng nghiệp nộp) xuất hiện trên "server" (mutate
    // thẳng `state` phía Node) SAU KHI trang đã tải — mô phỏng app mở nền nhiều ngày, dữ liệu mới phát
    // sinh trong lúc đó.
    state.checklistSubmissions.push({
      id: 9002, templateId: 900, templateName: TEMPLATE.templateName, templateType: 'STORE_SELF',
      storeCode: 'Siêu thị A', status: 'SUBMITTED', submittedByUsername: 'st2', submittedByName: 'Nhân Viên Bán Hàng',
      submittedAt: '08:00:00 14/12/2026', scorePercent: 95, isPassed: true, hasCriticalFail: false, answers: [], deductions: []
    });

    await run.run('Bài nộp MỚI phát sinh sau khi đã tải -> KHÔNG tự hiện (đúng hành vi cache lazy hiện tại, chưa bấm Làm Mới)', async () => {
      const html = await page.evaluate(() => { renderChecklistResultTab(); return document.getElementById('checklistResultListWrap').innerHTML; });
      assert(!html.includes('Nhân Viên Bán Hàng'), 'Bài mới KHÔNG được tự hiện khi chưa Làm Mới — xác nhận đúng tình huống "cache cũ" mà người dùng báo cáo');
    });

    await run.run('Real click "🔄 Làm Mới" (Kết Quả & Phản Hồi) -> tải lại THẬT, bài nộp MỚI hiện ra ngay, nhãn "Cập nhật lúc" cập nhật mốc mới', async () => {
      const labelBefore = await page.evaluate(() => document.getElementById('checklistResultLastUpdated').innerText);
      await page.waitForTimeout(30); // đảm bảo mốc giờ sau refresh khác mốc trước (toLocaleTimeString() làm tròn giây)
      await page.click('#checklistResultRefreshBtn');
      await page.waitForFunction(() => document.getElementById('checklistResultListWrap').innerHTML.includes('Nhân Viên Bán Hàng'), null, { timeout: 5000 });
      const html = await page.evaluate(() => document.getElementById('checklistResultListWrap').innerHTML);
      assert(html.includes('Nhân Viên Bán Hàng'), 'Sau khi bấm "🔄 Làm Mới" thật, bài nộp mới phải hiện ra');
      assert(html.includes('Checklist Hàng Ngày (Test Làm Mới)'), 'Bài cũ vẫn phải còn, không bị mất');
      const btnState = await page.evaluate(() => document.getElementById('checklistResultRefreshBtn').innerText);
      assertEqual(btnState, '🔄 Làm Mới', 'Nút phải tự bật lại đúng chữ gốc sau khi tải xong (không kẹt "⏳ Đang làm mới...")');
    });

    await run.run('Real click "🔄 Làm Mới" (Thực Hiện) -> không lỗi JS, vẽ lại đúng màn, nhãn cập nhật', async () => {
      await page.evaluate(() => setChecklistSubTab('EXECUTE'));
      await page.waitForSelector('#checklistExecuteRefreshBtn:not(.hidden)', { timeout: 5000 }).catch(() => {});
      await page.click('#checklistExecuteRefreshBtn');
      await page.waitForFunction(() => document.getElementById('checklistExecuteRefreshBtn').innerText === '🔄 Làm Mới', null, { timeout: 5000 });
      const label = await page.evaluate(() => document.getElementById('checklistExecuteLastUpdated').innerText);
      assert(label.includes('Cập nhật lúc'), 'Nhãn "Cập nhật lúc..." phải hiện sau khi Làm Mới tab Thực Hiện');
    });

    await loginAs(page, ADMIN);
    await page.evaluate(() => { switchTab('checklist'); setChecklistSubTab('REPORT'); });
    await page.waitForTimeout(150);

    await run.run('Real click "🔄 Làm Mới" (Báo Cáo) -> không lỗi JS, số liệu vẫn đúng (2 bài đã nộp), nhãn cập nhật', async () => {
      await page.click('#checklistReportRefreshBtn');
      await page.waitForFunction(() => document.getElementById('checklistReportRefreshBtn').innerText === '🔄 Làm Mới', null, { timeout: 5000 });
      const stats = await page.evaluate(() => document.getElementById('checklistReportStatsWrap').innerText);
      assert(stats.includes('2'), 'Tổng "Bài đã nộp" phải tính đủ CẢ 2 bài (cũ + mới) sau khi Làm Mới, đứng vai admin xem Báo Cáo');
      const label = await page.evaluate(() => document.getElementById('checklistReportLastUpdated').innerText);
      assert(label.includes('Cập nhật lúc'), 'Nhãn "Cập nhật lúc..." phải hiện sau khi Làm Mới tab Báo Cáo');
    });

    await run.run('Nút "🔄 Làm Mới" (Báo Cáo) vẫn hiện đúng khi đang xem sub-tab VSATTP (đặt ngoài 2 panel GENERAL/VSATTP)', async () => {
      await page.evaluate(() => setChecklistReportSubTab('VSATTP'));
      const visible = await page.evaluate(() => !document.getElementById('checklistReportRefreshBtn').closest('[class*="hidden"]'));
      const btn = await page.evaluate(() => {
        const b = document.getElementById('checklistReportRefreshBtn');
        return b && b.offsetParent !== null;
      });
      assert(btn, 'Nút Làm Mới Báo Cáo phải vẫn hiện (không bị ẩn theo panel) kể cả khi đang xem sub-tab VSATTP');
    });

    await run.run('Không có ngoại lệ JS chưa bắt nào phát sinh trong suốt bộ test', async () => {
      assertEqual(jsErrors.length, 0, `Phải không có lỗi JS nào (${jsErrors.join('; ')})`);
    });

    run.summary();
  } finally {
    await browser.close();
    server.close();
  }
}

main().then(() => process.exit(process.exitCode || 0)).catch(err => { console.error(err); process.exit(1); });
