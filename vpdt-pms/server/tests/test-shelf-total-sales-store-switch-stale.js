// tests/test-shelf-total-sales-store-switch-stale.js — vá lỗi agent review độc lập phát hiện (12/2026,
// đợt "Tổng Bán" Phase 2): sau khi admin/shelfAnyStoreAccess chọn khoảng ngày "Tổng Bán" lúc đang thao
// tác Siêu Thị A, rồi ĐỔI sang Siêu Thị B (qua "📍 Chọn Siêu Thị Để Thao Tác") — "Tổng Bán" PHẢI tự rơi
// về mặc định (trùng "Bán Hôm Nay") thay vì tiếp tục hiện số liệu CŨ của Siêu Thị A (lỗi thật agent
// review tái hiện được bằng Playwright, không chỉ lý thuyết). Áp dụng cho CẢ 3 tab Ghi Nhận/Hạn Sử
// Dụng/Đối Chiếu (cùng 1 nguyên nhân gốc, cùng 1 cách vá qua shelfTotalSalesRangeForCurrentDept()).
'use strict';
const assert = require('assert');
const { createRunner, assertEqual } = require('./testHarness');

async function main() {
  const { startStaticServer, createMockState, launchPage } = require('./testHarness');
  const PORT = 8981;
  const STORE_A = 'Siêu thị A';
  const STORE_B = 'Siêu thị B';
  const ADMIN = { username: 'admin1', name: 'Quản Trị Viên', dept: 'Phòng IT', perms: { admin: true }, active: true, totpEnabled: true, email: 'admin1@hcrc.vn' };
  const today = new Date().toISOString();
  const shelfRecords = [
    { id: 1, dept: STORE_A, shelfLocationId: 1, shelfLocationCode: 'KE-A', shelfLocationName: 'Kệ A', maHang: 'SKU001', maVach: '', productName: 'Sản phẩm 1', quantity: 10, expiryDate: '2026-12-25', note: '', creator: 'admin1', creatorName: 'Quản Trị Viên', createdAt: today, lastScannedAt: today },
    { id: 2, dept: STORE_B, shelfLocationId: 2, shelfLocationCode: 'KE-B', shelfLocationName: 'Kệ B', maHang: 'SKU001', maVach: '', productName: 'Sản phẩm 1', quantity: 10, expiryDate: '2026-12-25', note: '', creator: 'admin1', creatorName: 'Quản Trị Viên', createdAt: today, lastScannedAt: today }
  ];
  const state = createMockState({
    depts: ['Phòng IT', STORE_A, STORE_B], stores: [STORE_A, STORE_B], users: [ADMIN],
    shelfRecords
  });
  state.storeExternalCodes = { [STORE_A]: '101', [STORE_B]: '102' };
  // "Tổng Bán" (report-range) — mock trả CẢ 2 siêu thị cùng lúc (đúng mirror resolveShelfReportableDepts()
  // thật trả về MỌI dept admin được xem, không phải chỉ 1 dept).
  state.__mockSalesQuantityRangeByDept = { [STORE_A]: { SKU001: 3 }, [STORE_B]: { SKU001: 7 } };
  state.__mockSalesQuantityRangeDayCount = 7;
  // "Bán Hôm Nay" — để trống (__mockSalesQuantityByMaHang không set) -> hiện "—", dễ phân biệt với "3"/"7".
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();
  const jsErrors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') jsErrors.push('[console.error] ' + msg.text()); });
  page.on('pageerror', (err) => jsErrors.push('[pageerror] ' + (err && err.stack || String(err))));

  async function switchOverrideStore(storeName) {
    await page.click('#vanHanhShelfStoreOverrideSearchInput');
    await page.fill('#vanHanhShelfStoreOverrideSearchInput', storeName);
    await page.waitForTimeout(80);
    await page.click('#vanHanhShelfStoreOverrideDropdown [data-sdd-idx="0"]');
    await page.waitForTimeout(150);
  }

  try {
    await page.evaluate(async (u) => { window.__resetCapture && window.__resetCapture(); await proceedAfterAuth(u); }, ADMIN);
    await page.evaluate(() => { switchTab('vanHanh'); });
    await page.click('[data-op="setVanHanhSubTab"][data-tab="SHELF"]');
    await switchOverrideStore(STORE_A);
    await page.click('#btnVhShelfSubRecord');
    await page.waitForTimeout(200);

    await run.run('"📷 Ghi Nhận" (Siêu Thị A): chọn khoảng ngày -> "Tổng Bán" = 3 (đúng số của Siêu Thị A)', async () => {
      await page.click('[data-op="toggleShelfRecordTotalSalesPanel"]');
      await page.waitForTimeout(60);
      await page.click('[data-op="setShelfRecordTotalSalesPreset"][data-arg0="7"]');
      await page.click('[data-op="loadShelfRecordTotalSalesRange"]');
      await page.waitForTimeout(200);
      const totalSold = await page.evaluate(() => document.querySelector('#vhShelfRecordRecentBody tr')?.children[6]?.textContent.trim());
      assertEqual(totalSold, '3', `"Tổng Bán" lúc đang ở Siêu Thị A phải là 3, thực tế: ${totalSold}`);
    });

    await run.run('ĐỔI sang Siêu Thị B -> "Tổng Bán" PHẢI tự rơi về mặc định (KHÔNG còn kẹt số "3" của Siêu Thị A)', async () => {
      await switchOverrideStore(STORE_B);
      const totalSold = await page.evaluate(() => document.querySelector('#vhShelfRecordRecentBody tr')?.children[6]?.textContent.trim());
      assert.notStrictEqual(totalSold, '3', `LỖI THẬT (agent review phát hiện): "Tổng Bán" vẫn kẹt số "3" của Siêu Thị A cũ sau khi đổi sang Siêu Thị B, thực tế: ${totalSold}`);
      const headerLabel = await page.evaluate(() => document.getElementById('shelfRecordTotalSalesColHeader')?.textContent.trim());
      assert(headerLabel.includes('hôm nay'), `Header "Tổng Bán" phải tự trở về "(hôm nay)" khi đổi siêu thị, thực tế: "${headerLabel}"`);
    });

    await run.run('"⏰ Hạn Sử Dụng" (vẫn đang ở Siêu Thị B): chọn khoảng ngày -> đúng 7, rồi đổi lại Siêu Thị A -> không kẹt số 7', async () => {
      await page.click('#btnVhShelfSubExpiry');
      await page.waitForTimeout(200);
      await page.click('[data-op="toggleShelfExpiryTotalSalesPanel"]');
      await page.waitForTimeout(60);
      await page.click('[data-op="setShelfExpiryTotalSalesPreset"][data-arg0="7"]');
      await page.click('[data-op="loadShelfExpiryTotalSalesRange"]');
      await page.waitForTimeout(200);
      const totalSoldB = await page.evaluate(() => document.querySelector('#vhShelfExpiryBody tr')?.children[6]?.textContent.trim());
      assertEqual(totalSoldB, '7', `"Tổng Bán" (Hạn Sử Dụng) lúc đang ở Siêu Thị B phải là 7, thực tế: ${totalSoldB}`);
      await switchOverrideStore(STORE_A);
      await page.click('#btnVhShelfSubExpiry');
      await page.waitForTimeout(200);
      const totalSoldAfter = await page.evaluate(() => document.querySelector('#vhShelfExpiryBody tr')?.children[6]?.textContent.trim());
      assert.notStrictEqual(totalSoldAfter, '7', `LỖI THẬT: "Tổng Bán" (Hạn Sử Dụng) vẫn kẹt số "7" của Siêu Thị B sau khi đổi về Siêu Thị A, thực tế: ${totalSoldAfter}`);
    });

    await run.run('Kết quả tải về TRỄ không đè lên lựa chọn mới hơn (Ghi Nhận và Báo Cáo)', async () => {
      const r = await page.evaluate(async () => {
        const origFetch = window.fetch; const waiting = [];
        window.fetch = (url, ...a) => String(url).includes('/report-range') ? new Promise(done => waiting.push(() => done(new Response('{"byDept":{},"dayCount":7}', { status: 200 })))) : origFetch(url, ...a);
        const out = {};
        try {
          setShelfRecordTotalSalesPreset(7); const p1 = loadShelfRecordTotalSalesRange();
          clearShelfRecordTotalSalesRange(); waiting.shift()(); await p1;
          out.record = document.getElementById('shelfRecordTotalSalesColHeader').textContent;
          setShelfSalesQtyRangePreset(7); const p2 = loadShelfSalesQtyRange();
          clearShelfSalesQtyRange(); waiting.shift()(); await p2;
          out.report = document.getElementById('shelfReportTotalSalesColHeader').textContent;
          setShelfSalesQtyRangePreset(7); const p3 = loadShelfSalesQtyRange(); waiting.shift()(); await p3;
          out.reportOk = document.getElementById('shelfReportTotalSalesColHeader').textContent;
          clearShelfSalesQtyRange();
          setShelfRecordTotalSalesPreset(7); const before = shelfStoreOverrideDept; const p4 = loadShelfRecordTotalSalesRange();
          shelfStoreOverrideDept = (DB.stores || []).find(s => s !== getEffectiveShelfDept()); waiting.shift()(); await p4;
          out.switched = [...document.querySelectorAll('#vanHanhSection *')].filter(e => !e.children.length && e.textContent.includes('Đã đổi siêu thị')).length;
          out.switchedHeader = document.getElementById('shelfRecordTotalSalesColHeader').textContent;
          shelfStoreOverrideDept = before;
        } finally { window.fetch = origFetch; }
        return out;
      });
      assert(r.record.includes('hôm nay'), r.record);
      assert(r.report.includes('hôm nay'), r.report);
      assert(!r.reportOk.includes('hôm nay'), r.reportOk);
      assertEqual(r.switched, 1, 'đổi siêu thị lúc đang tải: báo rõ, không ghi "Đang xem"');
      assert(r.switchedHeader.includes('hôm nay'), r.switchedHeader);
    });

    // Lưu ý: "📊 Đối Chiếu" dùng CHUNG đúng 1 helper shelfTotalSalesRangeForCurrentDept() + CHUNG cơ chế
    // gắn dept của fetchShelfSalesQuantityForOwnDeptRange() với 2 tab trên (không viết lại logic riêng)
    // — đã kiểm tra trực tiếp qua code (renderShelfReconciliationTable()/exportShelfReconciliationExcel()
    // ở module-vanhanh.js) nên không cần thêm kịch bản Playwright riêng ở đây: mock route /system-
    // inventory?scope=recon của HARNESS NÀY lọc cứng theo user.dept (không đọc header X-Shelf-Store-
    // Override như server thật — giới hạn riêng của mock, không phải hành vi server thật), nên không mô
    // phỏng đúng việc đổi siêu thị cho route đó. Phần "mặc định trùng Bán Hôm Nay"/"chọn khoảng ngày
    // đúng số" của Đối Chiếu đã có kịch bản riêng (không đổi siêu thị) ở test-shelf-sales-quantity-ui.js.

    const KNOWN_HARNESS_NOISE = 'Mock chỉ hỗ trợ patch-mode (__patchUser) cho /api/data/users';
    const realErrors = jsErrors.filter((e) => !e.includes(KNOWN_HARNESS_NOISE));
    assertEqual(realErrors.length, 0, 'LỖI: có lỗi JS phát sinh: ' + realErrors.join('\n'));
    console.log('PASS: Không có lỗi console.error/pageerror nào trong suốt quá trình thao tác THẬT');
  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => { console.error(err); process.exit(1); });
