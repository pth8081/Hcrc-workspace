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
  // lô 1 còn 0, lô 2 bị trừ 5 còn 15). SKU002 không có trong dữ liệu đối tác = chưa bán -> hiện 0.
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
        expiryDate: tr.children[8]?.textContent.trim(),
        soldToday: tr.children[5]?.textContent.trim(),
        totalSold: tr.children[6]?.textContent.trim(),
        remainingToday: tr.children[7]?.querySelector('span')?.textContent.trim()
      })));
      const lo1 = rows.find(r => r.expiryDate === '20/12/2026');
      const lo2 = rows.find(r => r.expiryDate === '28/12/2026');
      const lo3 = rows.find(r => r.maHang === 'SKU002');
      assert(!!lo1 && !!lo2 && !!lo3, `phải tìm thấy đủ 3 lô, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(lo1.soldToday, '10', `Lô hết hạn sớm (SL gốc 10) phải bị trừ HẾT (10), thực tế: ${lo1.soldToday}`);
      assertEqual(lo1.remainingToday, '0', `Lô hết hạn sớm phải còn lại 0, thực tế: ${lo1.remainingToday}`);
      assertEqual(lo2.soldToday, '5', `Lô hết hạn muộn chỉ nhận phần TRÀN SANG (15-10=5), thực tế: ${lo2.soldToday}`);
      assertEqual(lo2.remainingToday, '15', `Lô hết hạn muộn (SL gốc 20) còn lại 20-5=15, thực tế: ${lo2.remainingToday}`);
      assertEqual(lo3.soldToday, '0', `SKU002 chưa bán hôm nay phải hiện 0 (v32.62), thực tế: ${lo3.soldToday}`);
      // "Tổng Bán" mặc định (chưa chọn khoảng ngày) phải TRÙNG với "Bán Hôm Nay" (đúng yêu cầu người
      // dùng: "nếu ko chọn mặc định ngày hôm nay").
      assertEqual(lo1.totalSold, lo1.soldToday, 'Tổng Bán mặc định phải trùng Bán Hôm Nay (lô 1)');
      assertEqual(lo2.totalSold, lo2.soldToday, 'Tổng Bán mặc định phải trùng Bán Hôm Nay (lô 2)');
    });

    await run.run('"⏰ Hạn Sử Dụng": CÙNG đúng kết quả FEFO như Ghi Nhận (dùng chung 1 hàm phân bổ)', async () => {
      await page.click('#btnVhShelfSubExpiry');
      await page.waitForTimeout(250);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfExpiryBody tr')).map(tr => ({
        expiryDate: tr.children[8]?.textContent.trim(),
        soldToday: tr.children[5]?.textContent.trim(),
        totalSold: tr.children[6]?.textContent.trim(),
        remainingToday: tr.children[7]?.querySelector('span')?.textContent.trim()
      })));
      const lo1 = rows.find(r => r.expiryDate === '20/12/2026');
      const lo2 = rows.find(r => r.expiryDate === '28/12/2026');
      assertEqual(lo1.soldToday, '10');
      assertEqual(lo1.totalSold, lo1.soldToday, 'Tổng Bán mặc định phải trùng Bán Hôm Nay (Hạn Sử Dụng, lô 1)');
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

    // v32.71: số bán chia theo dòng. Dòng đầu bảng là lô 2 (SL 20): lô 1 (SL 10, hết hạn trước) trừ hết trước.
    await run.run('"📑 Báo Cáo": mặc định "Bán Hôm Nay" + "Tổng Bán" (trùng nhau, chưa chọn khoảng ngày) + TB Bán/Ngày = chính nó (1 ngày)', async () => {
      state.__mockSalesQuantityByDept = { 'Siêu thị Quận 1': { SKU001: 15 } };
      await page.click('#btnVhShelfSubReport');
      await page.waitForTimeout(300);
      const headerLabel = await page.evaluate(() => document.getElementById('shelfReportTotalSalesColHeader')?.textContent.trim());
      assert(headerLabel.includes('hôm nay'), `Header "Tổng Bán" mặc định phải ghi "(hôm nay)", thực tế: "${headerLabel}"`);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#shelfReportBody tr')).map(tr => ({
        maHang: tr.children[1]?.textContent.trim(), salesQtyToday: tr.children[5]?.textContent.trim(), totalSold: tr.children[6]?.textContent.trim(), avgPerDay: tr.children[7]?.textContent.trim()
      })));
      const row = rows.find(r => r.maHang === 'SKU001');
      assert(!!row, `phải tìm thấy dòng SKU001, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(row.salesQtyToday, '5', `"Bán Hôm Nay" lô 2 phải là 15-10=5, thực tế: ${row.salesQtyToday}`);
      assertEqual(row.totalSold, '5', `"Tổng Bán" mặc định phải TRÙNG "Bán Hôm Nay" (5), thực tế: ${row.totalSold}`);
      assertEqual(row.avgPerDay, '5', `TB Bán/Ngày = 5/1 ngày = 5, thực tế: ${row.avgPerDay}`);
    });

    await run.run('"📑 Báo Cáo": chọn khoảng ngày (7 ngày qua) -> gọi report-range, đổi header + TB Bán/Ngày tính đúng theo dayCount trả về, "Bán Hôm Nay" GIỮ NGUYÊN không đổi', async () => {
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
        maHang: tr.children[1]?.textContent.trim(), salesQtyToday: tr.children[5]?.textContent.trim(), totalSold: tr.children[6]?.textContent.trim(), avgPerDay: tr.children[7]?.textContent.trim()
      })));
      const row = rows.find(r => r.maHang === 'SKU001');
      assertEqual(row.salesQtyToday, '5', `"Bán Hôm Nay" phải GIỮ NGUYÊN 5 (không đổi theo khoảng ngày), thực tế: ${row.salesQtyToday}`);
      assertEqual(row.totalSold, '60', `"Tổng Bán" lô 2 phải là 70-10=60, thực tế: ${row.totalSold}`);
      assertEqual(row.avgPerDay, '8.6', `TB Bán/Ngày = 60/7 = 8.6, thực tế: ${row.avgPerDay}`);
    });

    await run.run('"📑 Báo Cáo": "✖ Về Lại Hôm Nay" -> "Tổng Bán" trả lại đúng dữ liệu "hôm nay", không còn kẹt ở khoảng ngày cũ', async () => {
      await page.click('[data-op="clearShelfSalesQtyRange"]');
      await page.waitForTimeout(250);
      const headerLabel = await page.evaluate(() => document.getElementById('shelfReportTotalSalesColHeader')?.textContent.trim());
      assert(headerLabel.includes('hôm nay'), `Header "Tổng Bán" phải trở về "(hôm nay)", thực tế: "${headerLabel}"`);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#shelfReportBody tr')).map(tr => ({
        maHang: tr.children[1]?.textContent.trim(), totalSold: tr.children[6]?.textContent.trim()
      })));
      const row = rows.find(r => r.maHang === 'SKU001');
      assertEqual(row.totalSold, '5', `"Tổng Bán" phải trở về đúng số "hôm nay" (5), không còn là 60 của khoảng ngày cũ, thực tế: ${row.totalSold}`);
    });

    await run.run('"📊 Đối Chiếu": MỚI thêm cột "Bán Hôm Nay"/"Tổng Bán" (trùng nhau mặc định)', async () => {
      state.__mockSystemInventoryRows = [
        { maHang: 'SKU001', tenHang: 'Sữa chua Vinamilk', soLuongTon: 25 },
        { maHang: 'SKU002', tenHang: 'Mì Hảo Hảo', soLuongTon: 5 }
      ];
      await page.evaluate(() => { switchTab('vanHanh'); setVanHanhShelfSubTab('RECON'); });
      await page.waitForTimeout(300);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfReconBody tr')).map(tr => ({
        maHang: tr.children[0]?.textContent.trim(), soldToday: tr.children[5]?.textContent.trim(), totalSold: tr.children[6]?.textContent.trim()
      })));
      const sku1 = rows.find(r => r.maHang === 'SKU001');
      const sku2 = rows.find(r => r.maHang === 'SKU002');
      assert(!!sku1 && !!sku2, `phải tìm thấy cả SKU001/SKU002, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(sku1.soldToday, '15', `"Bán Hôm Nay" (Đối Chiếu) phải hiện 15, thực tế: ${sku1.soldToday}`);
      assertEqual(sku1.totalSold, '15', `"Tổng Bán" (Đối Chiếu) mặc định phải TRÙNG "Bán Hôm Nay", thực tế: ${sku1.totalSold}`);
      assertEqual(sku2.soldToday, '0', `SKU002 chưa bán hôm nay phải hiện 0 (v32.62), thực tế: ${sku2.soldToday}`);
    });

    await run.run('"📊 Đối Chiếu": panel "🔍 Xem Tổng Bán Theo Khoảng Ngày" -> toggle/preset/load đổi đúng "Tổng Bán", "Bán Hôm Nay" GIỮ NGUYÊN', async () => {
      state.__mockSalesQuantityRangeByDept = { 'Siêu thị Quận 1': { SKU001: 42 } };
      state.__mockSalesQuantityRangeDayCount = 30;
      await page.click('[data-op="toggleShelfReconTotalSalesPanel"]');
      await page.waitForTimeout(80);
      await page.click('[data-op="setShelfReconTotalSalesPreset"][data-arg0="30"]');
      await page.click('[data-op="loadShelfReconTotalSalesRange"]');
      await page.waitForTimeout(250);
      const statusText = await page.evaluate(() => document.getElementById('shelfReconTotalSalesStatus')?.textContent.trim());
      assert(statusText.includes('✅'), `Phải báo thành công, thực tế: "${statusText}"`);
      const headerLabel = await page.evaluate(() => document.getElementById('shelfReconTotalSalesColHeader')?.textContent.trim());
      assert(!headerLabel.includes('hôm nay'), `Header phải đổi khỏi "(hôm nay)" sau khi chọn khoảng ngày, thực tế: "${headerLabel}"`);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfReconBody tr')).map(tr => ({
        maHang: tr.children[0]?.textContent.trim(), soldToday: tr.children[5]?.textContent.trim(), totalSold: tr.children[6]?.textContent.trim()
      })));
      const sku1 = rows.find(r => r.maHang === 'SKU001');
      assertEqual(sku1.soldToday, '15', `"Bán Hôm Nay" phải GIỮ NGUYÊN 15 (không đổi theo khoảng ngày), thực tế: ${sku1.soldToday}`);
      assertEqual(sku1.totalSold, '42', `"Tổng Bán" phải hiện đúng số khoảng ngày (42), thực tế: ${sku1.totalSold}`);
      // "✖ Về Lại Hôm Nay" -> Tổng Bán trả lại trùng Bán Hôm Nay.
      await page.click('[data-op="clearShelfReconTotalSalesRange"]');
      await page.waitForTimeout(250);
      const rowsAfterClear = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfReconBody tr')).map(tr => ({
        maHang: tr.children[0]?.textContent.trim(), totalSold: tr.children[6]?.textContent.trim()
      })));
      const sku1AfterClear = rowsAfterClear.find(r => r.maHang === 'SKU001');
      assertEqual(sku1AfterClear.totalSold, '15', `"✖ Về Lại Hôm Nay" phải trả Tổng Bán về trùng Bán Hôm Nay (15), thực tế: ${sku1AfterClear.totalSold}`);
    });

    await run.run('Chung mã vạch, số bán nằm ở mã hàng khác -> "—" chứ không phải 0; phản hồi về muộn không đè lượt mới', async () => {
      const r = await page.evaluate(async () => {
        const keep = DB.shelfRecords, dept = getEffectiveShelfDept(), real = window.fetch;
        const rec = (id, maHang, maVach) => ({ id, dept, maHang, maVach, quantity: 5, createdAt: '08:00:00 01/12/2026' });
        DB.shelfRecords = [rec(1, 'M1', 'V9'), rec(2, 'M2', 'V9'), rec(3, 'M3', 'V3')];
        const alloc = computeShelfSalesAllocationByRecordId(dept, { M2: 5 });
        DB.shelfRecords = keep;
        let release; const slow = new Promise(res => { release = res; }); let n = 0;
        window.fetch = async (u, o) => {
          if (!/\/sales-quantity(\?|$)/.test(String(u))) return real(u, o);
          const first = ++n === 1; if (first) await slow;
          return new Response(JSON.stringify({ byMaHang: { X: first ? 4 : 9 }, fetchedAt: new Date().toISOString() }));
        };
        const a = loadShelfSalesQuantityForToday(); await loadShelfSalesQuantityForToday(); release(); await a;
        window.fetch = real;
        const x = shelfSalesQuantityCache.byMaHang.X; await loadShelfSalesQuantityForToday();
        return { unsure: alloc.has(1), m2: alloc.get(2), m3: alloc.get(3), x };
      });
      assertEqual(r.unsure, false, 'M1 chưa rõ thì "—"'); assertEqual(r.m2 && r.m2.soldToday, 5, 'M2 có số bán thì trừ đúng dòng M2'); assertEqual(r.m3.soldToday, 0); assertEqual(r.x, 9, 'Lượt cũ về muộn phải bị bỏ');
    });

    await run.run('Dòng trạng thái: có giờ cập nhật; khi không lấy được thì nói lý do và cột hiện "—", không hiện 0', async () => {
      await page.click('#btnVhShelfSubReport'); await page.waitForTimeout(250);
      assert((await page.innerText('#shelfSalesStatus')).includes('cập nhật lúc'), 'Phải có giờ cập nhật');
      await page.evaluate(() => {
        window.__realFetch = window.fetch;
        window.fetch = async (u, o) => /\/sales-quantity(\?|$)/.test(String(u)) ? new Response(JSON.stringify({ error: 'Chưa có dữ liệu số bán hôm nay' }), { status: 404 }) : window.__realFetch(u, o);
      });
      try {
        await page.click('#btnVhShelfSubLocations').catch(() => {});
        await page.click('#btnVhShelfSubReport'); await page.waitForTimeout(250);
        assert((await page.innerText('#shelfSalesStatus')).includes('Chưa có dữ liệu số bán'), 'Phải nói lý do');
        const cells = await page.$$eval('#shelfReportBody tr', trs => trs.map(t => t.children[5]?.textContent.trim()));
        assert(cells.length && cells.every(c => c === '—'), 'Không có dữ liệu phải hiện "—": ' + cells.join());
      } finally { await page.evaluate(() => { window.fetch = window.__realFetch; }); }
      await page.click('#btnVhShelfSubRecord'); await page.waitForTimeout(250);
    });

    await run.run('"📷 Ghi Nhận": panel "🔍 Xem Tổng Bán Theo Khoảng Ngày" -> toggle/preset/load/clear hoạt động đúng qua thao tác bấm nút thật', async () => {
      await page.evaluate(() => { setVanHanhShelfSubTab('RECORD'); });
      await page.waitForTimeout(250);
      const panelHiddenBefore = await page.evaluate(() => document.getElementById('shelfRecordTotalSalesPanel')?.classList.contains('hidden'));
      assert(panelHiddenBefore, 'Panel "Tổng Bán" phải THU GỌN mặc định khi mới vào tab');
      await page.click('[data-op="toggleShelfRecordTotalSalesPanel"]');
      await page.waitForTimeout(80);
      const panelHiddenAfterToggle = await page.evaluate(() => document.getElementById('shelfRecordTotalSalesPanel')?.classList.contains('hidden'));
      assert(!panelHiddenAfterToggle, 'Bấm nút phải MỞ panel "Tổng Bán"');
      await page.click('[data-op="setShelfRecordTotalSalesPreset"][data-arg0="7"]');
      const fromVal = await page.evaluate(() => document.getElementById('srRecordTotalSalesDateFrom')?.value);
      const toVal = await page.evaluate(() => document.getElementById('srRecordTotalSalesDateTo')?.value);
      assert(!!fromVal && !!toVal, `Preset "7 ngày qua" phải tự điền Từ Ngày/Đến Ngày, thực tế: from="${fromVal}" to="${toVal}"`);
      state.__mockSalesQuantityRangeByDept = { 'Siêu thị Quận 1': { SKU001: 99 } };
      state.__mockSalesQuantityRangeDayCount = 7;
      await page.click('[data-op="loadShelfRecordTotalSalesRange"]');
      await page.waitForTimeout(250);
      const rowsAfterLoad = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfRecordRecentBody tr')).map(tr => ({
        expiryDate: tr.children[8]?.textContent.trim(), totalSold: tr.children[6]?.textContent.trim()
      })));
      const lo1AfterLoad = rowsAfterLoad.find(r => r.expiryDate === '20/12/2026');
      // FEFO giới hạn phần phân bổ cho lô 1 theo ĐÚNG số lượng gốc của lô đó (10) dù tổng bán toàn mã
      // hàng là 99 — phần CÒN LẠI (89) tràn sang lô 2 (hết hạn muộn hơn), không phải lỗi/thiếu dữ liệu.
      assertEqual(lo1AfterLoad.totalSold, '10', `"Tổng Bán" (Ghi Nhận) phải đổi đúng theo khoảng ngày đã chọn, FEFO giới hạn lô 1 ở đúng SL gốc (10), thực tế: ${lo1AfterLoad.totalSold}`);
      await page.click('[data-op="clearShelfRecordTotalSalesRange"]');
      await page.waitForTimeout(250);
      const rowsAfterClear = await page.evaluate(() => Array.from(document.querySelectorAll('#vhShelfRecordRecentBody tr')).map(tr => ({
        expiryDate: tr.children[8]?.textContent.trim(), totalSold: tr.children[6]?.textContent.trim(), soldToday: tr.children[5]?.textContent.trim()
      })));
      const lo1AfterClear = rowsAfterClear.find(r => r.expiryDate === '20/12/2026');
      assertEqual(lo1AfterClear.totalSold, lo1AfterClear.soldToday, '"✖ Về Lại Hôm Nay" phải trả "Tổng Bán" về trùng "Bán Hôm Nay" (Ghi Nhận)');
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
