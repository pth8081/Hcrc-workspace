// tests/test-shelf-sales-fefo-today-priority.js — "Phân bổ Bán Hôm Nay/Tổng Bán ưu tiên lô GHI NHẬN/
// CẬP NHẬT HÔM NAY trước" (12/2026, theo yêu cầu người dùng: "nếu ghi nhận ngày hôm nay lại nhỏ hơn số
// bán thì sẽ trừ vào ngày quá khứ... chưa ghi nhận mà vẫn bán thì lại trừ quá khứ cho đến khi nào hết
// thì thôi") — lô vừa ghi nhận/cập nhật HÔM NAY phản ánh đúng số đếm thật gần nhất, đáng tin hơn lô "quá
// khứ" có thể đã âm thầm bán hết từ nhiều ngày trước mà chưa ai cập nhật lại Số Lượng. Trong CÙNG 1
// nhóm (hôm nay hoặc quá khứ), vẫn giữ FEFO cũ (hết hạn sớm nhất trước).
//
// Kịch bản cố ý NGƯỢC HẲN kết quả FEFO-thuần-theo-hạn (để chứng minh thay đổi có tác dụng thật, không
// phải tình cờ trùng kết quả): Lô Quá Khứ hết hạn SỚM HƠN (FEFO cũ sẽ ưu tiên trừ lô này trước), nhưng
// Lô Hôm Nay phải được trừ TRƯỚC theo đúng quy tắc mới.
'use strict';
const { createRunner, assert, assertEqual } = require('./testHarness');

async function main() {
  const { startStaticServer, createMockState, launchPage } = require('./testHarness');
  const PORT = 8982;
  const USER = {
    username: 'cht1', name: 'Cửa Hàng Trưởng Q1', dept: 'Siêu thị Quận 1',
    perms: { vanHanhShelfTab: true, shelfRecordCreate: true, shelfLocationManage: true }, active: true, totpEnabled: true, email: 'cht1@hcrc.vn'
  };
  const SHELF_LOCATION = { id: 601, code: 'KE-B1', name: 'Kệ B1', category: 'Thực phẩm', dept: 'Siêu thị Quận 1', active: true };
  const today = new Date().toISOString();
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  // SKU999: Lô Quá Khứ (ghi nhận 2 ngày trước, HẾT HẠN SỚM HƠN — FEFO cũ sẽ ưu tiên trừ lô này trước)
  // + Lô Hôm Nay (ghi nhận HÔM NAY, hết hạn MUỘN HƠN). Tổng bán = 8 > Lô Hôm Nay (5) -> phải trừ HẾT Lô
  // Hôm Nay trước (5), phần dư (3) mới tràn sang Lô Quá Khứ.
  const shelfRecords = [
    { id: 1, dept: 'Siêu thị Quận 1', shelfLocationId: 601, shelfLocationCode: 'KE-B1', shelfLocationName: 'Kệ B1', maHang: 'SKU999', maVach: '', productName: 'Nước tương Chinsu', quantity: 10, expiryDate: '2026-12-20', note: '', creator: 'cht1', creatorName: 'Cửa Hàng Trưởng Q1', createdAt: twoDaysAgo, lastScannedAt: twoDaysAgo },
    { id: 2, dept: 'Siêu thị Quận 1', shelfLocationId: 601, shelfLocationCode: 'KE-B1', shelfLocationName: 'Kệ B1', maHang: 'SKU999', maVach: '', productName: 'Nước tương Chinsu', quantity: 5, expiryDate: '2027-06-10', note: '', creator: 'cht1', creatorName: 'Cửa Hàng Trưởng Q1', createdAt: today, lastScannedAt: today },
    // SKU888: CHỈ có lô quá khứ (không có lô nào ghi nhận hôm nay) -> toàn bộ sold phải trừ vào lô quá
    // khứ như bình thường (không có gì để ưu tiên).
    { id: 3, dept: 'Siêu thị Quận 1', shelfLocationId: 601, shelfLocationCode: 'KE-B1', shelfLocationName: 'Kệ B1', maHang: 'SKU888', maVach: '', productName: 'Dầu ăn Simply', quantity: 20, expiryDate: '2026-12-25', note: '', creator: 'cht1', creatorName: 'Cửa Hàng Trưởng Q1', createdAt: twoDaysAgo, lastScannedAt: twoDaysAgo },
    // SKU777: Lô Hôm Nay ĐỦ hoặc THỪA so với sold -> không được "tràn" sang lô quá khứ, lô quá khứ phải
    // giữ NGUYÊN remainingToday = quantity gốc (soldToday = 0).
    { id: 4, dept: 'Siêu thị Quận 1', shelfLocationId: 601, shelfLocationCode: 'KE-B1', shelfLocationName: 'Kệ B1', maHang: 'SKU777', maVach: '', productName: 'Mì Omachi', quantity: 15, expiryDate: '2026-12-22', note: '', creator: 'cht1', creatorName: 'Cửa Hàng Trưởng Q1', createdAt: twoDaysAgo, lastScannedAt: twoDaysAgo },
    { id: 5, dept: 'Siêu thị Quận 1', shelfLocationId: 601, shelfLocationCode: 'KE-B1', shelfLocationName: 'Kệ B1', maHang: 'SKU777', maVach: '', productName: 'Mì Omachi', quantity: 10, expiryDate: '2027-06-10', note: '', creator: 'cht1', creatorName: 'Cửa Hàng Trưởng Q1', createdAt: today, lastScannedAt: today }
  ];
  const state = createMockState({
    depts: ['Siêu thị Quận 1'], users: [USER],
    shelfLocations: [SHELF_LOCATION], shelfRecords
  });
  state.__mockSalesQuantityByMaHang = { SKU999: 8, SKU888: 12, SKU777: 4 };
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
    await page.click('#btnVhShelfSubRecord');
    await page.waitForTimeout(250);

    const getRows = () => page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfRecordRecentBody tr')).map(tr => ({
      maHang: tr.children[3]?.textContent.trim(),
      expiryDate: tr.children[8]?.textContent.trim(),
      soldToday: tr.children[5]?.textContent.trim(),
      remainingToday: tr.children[7]?.querySelector('span')?.textContent.trim()
    })));

    await run.run('SKU999: Lô Hôm Nay (hết hạn MUỘN hơn) PHẢI bị trừ TRƯỚC Lô Quá Khứ (hết hạn SỚM hơn) — ngược hẳn FEFO-thuần-theo-hạn cũ', async () => {
      const rows = await getRows();
      const loQuaKhu = rows.find(r => r.maHang === 'SKU999' && r.expiryDate === '20/12/2026');
      const loHomNay = rows.find(r => r.maHang === 'SKU999' && r.expiryDate === '10/6/2027');
      assert(!!loQuaKhu && !!loHomNay, `phải tìm thấy đủ 2 lô SKU999, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(loHomNay.soldToday, '5', `Lô Hôm Nay (SL gốc 5) phải bị trừ HẾT trước (5), thực tế: ${loHomNay.soldToday}`);
      assertEqual(loHomNay.remainingToday, '0', `Lô Hôm Nay phải còn lại 0, thực tế: ${loHomNay.remainingToday}`);
      assertEqual(loQuaKhu.soldToday, '3', `Lô Quá Khứ chỉ nhận phần TRÀN SANG (8-5=3), thực tế: ${loQuaKhu.soldToday}`);
      assertEqual(loQuaKhu.remainingToday, '7', `Lô Quá Khứ (SL gốc 10) còn lại 10-3=7, thực tế: ${loQuaKhu.remainingToday}`);
    });

    await run.run('SKU888: KHÔNG có lô nào ghi nhận hôm nay -> trừ thẳng vào lô quá khứ như bình thường', async () => {
      const rows = await getRows();
      const lo = rows.find(r => r.maHang === 'SKU888');
      assert(!!lo, `phải tìm thấy SKU888, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(lo.soldToday, '12', `Không có lô hôm nay -> trừ thẳng 12 vào lô quá khứ duy nhất, thực tế: ${lo.soldToday}`);
      assertEqual(lo.remainingToday, '8', `Lô quá khứ (SL gốc 20) còn lại 20-12=8, thực tế: ${lo.remainingToday}`);
    });

    await run.run('SKU777: Lô Hôm Nay ĐỦ hấp thụ hết sold (4 < 10) -> KHÔNG tràn sang lô quá khứ, lô quá khứ giữ NGUYÊN', async () => {
      const rows = await getRows();
      const loQuaKhu = rows.find(r => r.maHang === 'SKU777' && r.expiryDate === '22/12/2026');
      const loHomNay = rows.find(r => r.maHang === 'SKU777' && r.expiryDate === '10/6/2027');
      assert(!!loQuaKhu && !!loHomNay, `phải tìm thấy đủ 2 lô SKU777, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(loHomNay.soldToday, '4', `Lô Hôm Nay phải nhận TOÀN BỘ 4 (đủ hấp thụ), thực tế: ${loHomNay.soldToday}`);
      assertEqual(loHomNay.remainingToday, '6', `Lô Hôm Nay (SL gốc 10) còn lại 10-4=6, thực tế: ${loHomNay.remainingToday}`);
      assertEqual(loQuaKhu.soldToday, '0', `Lô Quá Khứ KHÔNG được trừ gì (đã đủ ở lô hôm nay), thực tế: ${loQuaKhu.soldToday}`);
      assertEqual(loQuaKhu.remainingToday, '15', `Lô Quá Khứ phải giữ NGUYÊN SL gốc 15, thực tế: ${loQuaKhu.remainingToday}`);
    });

    await run.run('"⏰ Hạn Sử Dụng": CÙNG đúng kết quả ưu tiên hôm nay như Ghi Nhận (dùng chung 1 hàm phân bổ)', async () => {
      await page.click('#btnVhShelfSubExpiry');
      await page.waitForTimeout(250);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfExpiryBody tr')).map(tr => ({
        maHang: tr.children[3]?.textContent.trim(),
        expiryDate: tr.children[8]?.textContent.trim(),
        soldToday: tr.children[5]?.textContent.trim(),
        remainingToday: tr.children[7]?.querySelector('span')?.textContent.trim()
      })));
      const loHomNay = rows.find(r => r.maHang === 'SKU999' && r.expiryDate === '10/6/2027');
      assert(!!loHomNay, `phải tìm thấy lô hôm nay SKU999 (10/6/2027), thực tế: ${JSON.stringify(rows)}`);
      assertEqual(loHomNay.soldToday, '5', `Hạn Sử Dụng phải CÙNG kết quả ưu tiên hôm nay (5), thực tế: ${loHomNay.soldToday}`);
    });

    await run.run('"Tổng Bán" (khoảng ngày) CŨNG áp dụng ĐÚNG quy tắc ưu tiên hôm nay (dùng chung 1 hàm phân bổ, chỉ khác dữ liệu đầu vào)', async () => {
      await page.click('#btnVhShelfSubRecord');
      await page.waitForTimeout(150);
      state.__mockSalesQuantityRangeByDept = { 'Siêu thị Quận 1': { SKU999: 8 } };
      state.__mockSalesQuantityRangeDayCount = 7;
      await page.click('[data-op="toggleShelfRecordTotalSalesPanel"]');
      await page.waitForTimeout(60);
      await page.click('[data-op="setShelfRecordTotalSalesPreset"][data-arg0="7"]');
      await page.click('[data-op="loadShelfRecordTotalSalesRange"]');
      await page.waitForTimeout(200);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfRecordRecentBody tr')).map(tr => ({
        maHang: tr.children[3]?.textContent.trim(), expiryDate: tr.children[8]?.textContent.trim(), totalSold: tr.children[6]?.textContent.trim()
      })));
      const loHomNay = rows.find(r => r.maHang === 'SKU999' && r.expiryDate === '10/6/2027');
      const loQuaKhu = rows.find(r => r.maHang === 'SKU999' && r.expiryDate === '20/12/2026');
      assertEqual(loHomNay.totalSold, '5', `"Tổng Bán" (Lô Hôm Nay) phải ưu tiên trừ hết trước (5), thực tế: ${loHomNay.totalSold}`);
      assertEqual(loQuaKhu.totalSold, '3', `"Tổng Bán" (Lô Quá Khứ) chỉ nhận phần tràn sang (3), thực tế: ${loQuaKhu.totalSold}`);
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
