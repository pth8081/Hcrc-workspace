// tests/test-shelf-sales-quantity-ui.js — "Số Lượng Bán" (12/2026, theo yêu cầu người dùng: thêm cột Số
// Lượng Bán cạnh cột Số Lượng ở "📷 Ghi Nhận"/"⏰ Hạn Sử Dụng"/"📑 Báo Cáo", cột tham khảo ở "🔔 Ngưỡng
// Tồn") — Playwright THẬT (click/fill, không chỉ gọi hàm nội bộ), mock 3 route mới qua
// state.__mockSalesQuantityByMaHang/__mockSalesQuantityByDept/__mockSalesQuantityRangeByDept (xem
// tests/testHarness.js). Trọng tâm: phân bổ FEFO (hết hạn sớm nhất bị trừ trước) khi 1 mã hàng có NHIỀU
// lô, và xác nhận Ngưỡng Tồn KHÔNG đổi màu Trạng Thái dù có thêm cột "Đã Bán"/"Còn Lại".
'use strict';
const { createRunner, assert, assertEqual } = require('./testHarness');

async function main() {
  const { startStaticServer, createMockState, launchPage } = require('./testHarness');
  const PORT = 8979;
  const USER = {
    username: 'cht1', name: 'Cửa Hàng Trưởng Q1', dept: 'Siêu thị Quận 1',
    perms: { vanHanhShelfTab: true, shelfRecordCreate: true, shelfLocationManage: true }, active: true, totpEnabled: true, email: 'cht1@hcrc.vn'
  };
  const SHELF_LOCATION = { id: 601, code: 'KE-B1', name: 'Kệ B1', category: 'Thực phẩm', dept: 'Siêu thị Quận 1', active: true };
  const today = new Date().toISOString();
  // 2 lô CÙNG mã hàng SKU001, hạn khác nhau — lô 1 hết hạn SỚM HƠN lô 2 -> FEFO phải trừ lô 1 trước.
  const shelfRecords = [
    { id: 1, dept: 'Siêu thị Quận 1', shelfLocationId: 601, shelfLocationCode: 'KE-B1', shelfLocationName: 'Kệ B1', maHang: 'SKU001', maVach: '', productName: 'Sữa chua Vinamilk', quantity: 10, expiryDate: '2026-12-20', note: '', creator: 'cht1', creatorName: 'Cửa Hàng Trưởng Q1', createdAt: today, lastScannedAt: today },
    { id: 2, dept: 'Siêu thị Quận 1', shelfLocationId: 601, shelfLocationCode: 'KE-B1', shelfLocationName: 'Kệ B1', maHang: 'SKU001', maVach: '', productName: 'Sữa chua Vinamilk', quantity: 20, expiryDate: '2026-12-28', note: '', creator: 'cht1', creatorName: 'Cửa Hàng Trưởng Q1', createdAt: today, lastScannedAt: today },
    { id: 3, dept: 'Siêu thị Quận 1', shelfLocationId: 601, shelfLocationCode: 'KE-B1', shelfLocationName: 'Kệ B1', maHang: 'SKU002', maVach: '', productName: 'Mì Hảo Hảo', quantity: 5, expiryDate: '2027-02-01', note: '', creator: 'cht1', creatorName: 'Cửa Hàng Trưởng Q1', createdAt: today, lastScannedAt: today }
  ];
  const shelfStockThresholds = [
    { id: 1, dept: 'Siêu thị Quận 1', maHang: 'SKU001', maVach: '', category: '', minQuantity: 5, extraRecipientUsernames: [], active: true }
  ];
  const state = createMockState({
    depts: ['Siêu thị Quận 1'], users: [USER],
    shelfLocations: [SHELF_LOCATION], shelfRecords, shelfStockThresholds
  });
  // Đối tác BRGMART báo SKU001 đã bán 15 hôm nay (nhiều hơn lô 1 — SL 10 — nên phải "tràn" sang lô 2:
  // lô 1 còn 0, lô 2 bị trừ 5 còn 15). SKU002 không có trong dữ liệu đối tác -> hiện "—".
  state.__mockSalesQuantityByMaHang = { SKU001: 15 };
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();
  const jsErrors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') jsErrors.push('[console.error] ' + msg.text()); });
  page.on('pageerror', (err) => jsErrors.push('[pageerror] ' + (err && err.stack || String(err))));

  try {
    await page.evaluate(async (u) => { window.__resetCapture && window.__resetCapture(); await proceedAfterAuth(u); }, USER);
    await page.evaluate(() => { switchTab('vanHanh'); });
    await page.click('[data-op="setVanHanhSubTab"][data-tab="SHELF"]');

    await run.run('"📷 Ghi Nhận": FEFO phân bổ đúng — lô hết hạn sớm (20/12) bị trừ hết trước, phần dư tràn sang lô hết hạn muộn (10/01)', async () => {
      await page.click('#btnVhShelfSubRecord');
      await page.waitForTimeout(250);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfRecordRecentBody tr')).map(tr => ({
        maHang: tr.children[3]?.textContent.trim(),
        expiryDate: tr.children[7]?.textContent.trim(),
        soldToday: tr.children[5]?.textContent.trim(),
        remainingToday: tr.children[6]?.textContent.trim()
      })));
      const lo1 = rows.find(r => r.expiryDate === '20/12/2026');
      const lo2 = rows.find(r => r.expiryDate === '28/12/2026');
      const lo3 = rows.find(r => r.maHang === 'SKU002');
      assert(!!lo1 && !!lo2 && !!lo3, `phải tìm thấy đủ 3 lô, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(lo1.soldToday, '10', `Lô hết hạn sớm (SL gốc 10) phải bị trừ HẾT (10), thực tế: ${lo1.soldToday}`);
      assertEqual(lo1.remainingToday, '0', `Lô hết hạn sớm phải còn lại 0, thực tế: ${lo1.remainingToday}`);
      assertEqual(lo2.soldToday, '5', `Lô hết hạn muộn chỉ nhận phần TRÀN SANG (15-10=5), thực tế: ${lo2.soldToday}`);
      assertEqual(lo2.remainingToday, '15', `Lô hết hạn muộn (SL gốc 20) còn lại 20-5=15, thực tế: ${lo2.remainingToday}`);
      assertEqual(lo3.soldToday, '—', `SKU002 không có trong dữ liệu đối tác phải hiện "—", thực tế: ${lo3.soldToday}`);
    });

    await run.run('"⏰ Hạn Sử Dụng": CÙNG đúng kết quả FEFO như Ghi Nhận (dùng chung 1 hàm phân bổ)', async () => {
      await page.click('#btnVhShelfSubExpiry');
      await page.waitForTimeout(250);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfExpiryBody tr')).map(tr => ({
        expiryDate: tr.children[7]?.textContent.trim(),
        soldToday: tr.children[5]?.textContent.trim(),
        remainingToday: tr.children[6]?.textContent.trim()
      })));
      const lo1 = rows.find(r => r.expiryDate === '20/12/2026');
      const lo2 = rows.find(r => r.expiryDate === '28/12/2026');
      assertEqual(lo1.soldToday, '10');
      assertEqual(lo1.remainingToday, '0');
      assertEqual(lo2.soldToday, '5');
      assertEqual(lo2.remainingToday, '15');
    });

    await run.run('"🔔 Ngưỡng Tồn": hiện cột "Đã Bán"/"Còn Lại" THAM KHẢO, KHÔNG đổi màu/badge Trạng Thái (vẫn tính theo Tồn Hôm Nay như cũ)', async () => {
      await page.click('#btnVhShelfSubThreshold');
      await page.waitForTimeout(250);
      const row = await page.evaluate(() => {
        const tr = document.querySelector('#vhShelfThresholdBody tr');
        return tr ? {
          rowClass: tr.className,
          soldToday: tr.children[3]?.textContent.trim(),
          remaining: tr.children[4]?.textContent.trim(),
          badgeText: tr.children[2]?.textContent.trim()
        } : null;
      });
      assert(!!row, 'phải có đúng 1 dòng ngưỡng');
      // Tồn Hôm Nay = 30 (10+20, cả 2 lô SKU001 cùng tạo hôm nay) >> ngưỡng tối thiểu 5 -> vẫn "An toàn"
      // (🟢), KHÔNG bị đổi thành đỏ/vàng dù "Còn Lại" (30-15=15) khác với "Tồn Hôm Nay".
      assert(row.badgeText.includes('An toàn'), `Trạng Thái phải vẫn là "An toàn" (không đổi logic cảnh báo), thực tế: "${row.badgeText}"`);
      assert(!row.rowClass.includes('bg-red-50') && !row.rowClass.includes('bg-amber-50'), `Màu dòng không được đổi theo cột tham khảo mới, thực tế class: "${row.rowClass}"`);
      assertEqual(row.soldToday, '15', `Cột "Đã Bán" phải hiện đúng tổng Số Lượng Bán của mã hàng (15), thực tế: ${row.soldToday}`);
      assertEqual(row.remaining, '15', `Cột "Còn Lại" ước tính = Tồn Hôm Nay(30) - Đã Bán(15) = 15, thực tế: ${row.remaining}`);
    });

    await run.run('"📑 Báo Cáo": mặc định "(hôm nay)" hiện đúng Số Lượng Bán + TB Bán/Ngày = chính nó (1 ngày)', async () => {
      state.__mockSalesQuantityByDept = { 'Siêu thị Quận 1': { SKU001: 15 } };
      await page.click('#btnVhShelfSubReport');
      await page.waitForTimeout(300);
      const headerLabel = await page.evaluate(() => document.getElementById('shelfReportSalesQtyColHeader')?.textContent.trim());
      assert(headerLabel.includes('hôm nay'), `Header mặc định phải ghi "(hôm nay)", thực tế: "${headerLabel}"`);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#shelfReportBody tr')).map(tr => ({
        maHang: tr.children[1]?.textContent.trim(), salesQty: tr.children[5]?.textContent.trim(), avgPerDay: tr.children[6]?.textContent.trim()
      })));
      const row = rows.find(r => r.maHang === 'SKU001');
      assert(!!row, `phải tìm thấy dòng SKU001, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(row.salesQty, '15');
      assertEqual(row.avgPerDay, '15', `TB Bán/Ngày = 15/1 ngày = 15, thực tế: ${row.avgPerDay}`);
    });

    await run.run('"📑 Báo Cáo": chọn khoảng ngày (7 ngày qua) -> gọi report-range, đổi header + TB Bán/Ngày tính đúng theo dayCount trả về', async () => {
      state.__mockSalesQuantityRangeByDept = { 'Siêu thị Quận 1': { SKU001: 70 } };
      state.__mockSalesQuantityRangeDayCount = 7;
      await page.click('[data-op="toggleShelfSalesQtyRangePanel"]');
      await page.waitForTimeout(80);
      await page.click('[data-op="setShelfSalesQtyRangePreset"][data-arg0="7"]');
      await page.click('[data-op="loadShelfSalesQtyRange"]');
      await page.waitForTimeout(250);
      const statusText = await page.evaluate(() => document.getElementById('shelfSalesQtyRangeStatus')?.textContent.trim());
      assert(statusText.includes('✅'), `Phải báo thành công, thực tế: "${statusText}"`);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#shelfReportBody tr')).map(tr => ({
        maHang: tr.children[1]?.textContent.trim(), salesQty: tr.children[5]?.textContent.trim(), avgPerDay: tr.children[6]?.textContent.trim()
      })));
      const row = rows.find(r => r.maHang === 'SKU001');
      assertEqual(row.salesQty, '70', `Phải hiện đúng tổng 7 ngày (70), thực tế: ${row.salesQty}`);
      assertEqual(row.avgPerDay, '10', `TB Bán/Ngày = 70/7 = 10, thực tế: ${row.avgPerDay}`);
    });

    await run.run('"📑 Báo Cáo": "✖ Về Lại Hôm Nay" -> trả lại đúng dữ liệu "hôm nay", không còn kẹt ở khoảng ngày cũ', async () => {
      await page.click('[data-op="clearShelfSalesQtyRange"]');
      await page.waitForTimeout(250);
      const headerLabel = await page.evaluate(() => document.getElementById('shelfReportSalesQtyColHeader')?.textContent.trim());
      assert(headerLabel.includes('hôm nay'), `Header phải trở về "(hôm nay)", thực tế: "${headerLabel}"`);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#shelfReportBody tr')).map(tr => ({
        maHang: tr.children[1]?.textContent.trim(), salesQty: tr.children[5]?.textContent.trim()
      })));
      const row = rows.find(r => r.maHang === 'SKU001');
      assertEqual(row.salesQty, '15', `Phải trở về đúng số "hôm nay" (15), không còn là 70 của khoảng ngày cũ, thực tế: ${row.salesQty}`);
    });

    assertEqual(jsErrors.length, 0, 'LỖI: có lỗi JS phát sinh: ' + jsErrors.join('\n'));
    console.log('PASS: Không có lỗi console.error/pageerror nào trong suốt quá trình thao tác THẬT');
  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => { console.error(err); process.exit(1); });
